from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.schemas.research import ResearchFact, ResearchResults, ResearchSourceLead
from app.schemas.scripts import ScriptOutlineSection, ScriptResults, VisualDirection
from app.schemas.topics import GeneratedTopic, TopicResults
from app.worker import run_once
from tests.conftest import install_fake_openai


def _make_fake_response(parsed_obj, annotations=None):
    content = SimpleNamespace(annotations=annotations or [])
    message = SimpleNamespace(type="message", content=[content])
    usage = SimpleNamespace(input_tokens=120, output_tokens=240, total_tokens=360)
    return SimpleNamespace(output_parsed=parsed_obj, output=[message], usage=usage)


def test_end_to_end_phase1_workflow(
    editor_client: tuple[TestClient, dict[str, str]],
    reviewer_client: tuple[TestClient, dict[str, str]],
    clean_db: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ed_tc, ed_hdrs = editor_client
    rev_tc, rev_hdrs = reviewer_client
    channel_id = clean_db["channel_id"]

    def fake_parse(**kwargs):
        fmt = kwargs["text_format"]
        if fmt is TopicResults:
            return _make_fake_response(
                TopicResults(
                    topics=[
                        GeneratedTopic(
                            title="How Solid-State Batteries Actually Work",
                            angle="Physics vs manufacturing reality",
                            audience_promise="Understand electrolyte breakthroughs without hype.",
                            rationale="High evergreen interest.",
                            priority_score=8.7,
                        )
                    ]
                )
            )
        if fmt is ResearchResults:
            annotation = SimpleNamespace(
                type="url_citation",
                url_citation=SimpleNamespace(title="Nature Energy Review", url="https://nature.com/articles/example"),
            )
            return _make_fake_response(
                ResearchResults(
                    summary="Solid-state electrolytes replace liquid organic solvents.",
                    key_facts=[
                        ResearchFact(
                            claim="Dendrite suppression remains a key manufacturing challenge.",
                            confidence="high",
                            verification_needed=True,
                            suggested_primary_source="Peer-reviewed battery engineering journals",
                        )
                    ],
                    source_leads=[
                        ResearchSourceLead(
                            publisher_or_institution="NREL",
                            search_query="NREL solid state electrolyte manufacturing",
                            why_relevant="Primary lab benchmark data",
                        )
                    ],
                    uncertainty_notes=["Commercial timelines vary by OEM."],
                ),
                annotations=[annotation],
            )
        if fmt is ScriptResults:
            return _make_fake_response(
                ScriptResults(
                    title="Solid-State Batteries Explained",
                    hook="Why your phone still uses a 1991 battery chemistry.",
                    outline=[ScriptOutlineSection(heading="Intro", purpose="Frame the bottleneck")],
                    narration="Lithium-ion batteries have dominated for decades...",
                    visual_directions=[
                        VisualDirection(section="Intro", visual="Animated cell cross-section")
                    ],
                    estimated_duration_seconds=540,
                )
            )
        raise AssertionError(f"Unexpected format {fmt}")

    install_fake_openai(monkeypatch, fake_parse)

    # 1. Enqueue topic generation with idempotency key
    gen_res = ed_tc.post(
        "/api/v1/topics/generate",
        headers={**ed_hdrs, "Idempotency-Key": "idem-gen-1"},
        json={"channel_id": channel_id, "niche": "Tech", "audience": "Adults", "count": 1},
    )
    assert gen_res.status_code == 202
    job_id = gen_res.json()["job"]["id"]

    # Duplicate key returns same job
    dup_res = ed_tc.post(
        "/api/v1/topics/generate",
        headers={**ed_hdrs, "Idempotency-Key": "idem-gen-1"},
        json={"channel_id": channel_id, "niche": "Tech", "audience": "Adults", "count": 1},
    )
    assert dup_res.status_code == 202
    assert dup_res.json()["deduplicated"] is True
    assert dup_res.json()["job"]["id"] == job_id

    assert run_once() is True
    job_status = ed_tc.get(f"/api/v1/jobs/{job_id}").json()["job"]
    assert job_status["status"] == "succeeded"
    topic_id = job_status["result"]["topic_ids"][0]

    # 2. Enqueue research & run worker
    res_job = ed_tc.post(f"/api/v1/topics/{topic_id}/research", headers=ed_hdrs)
    assert res_job.status_code == 202
    assert run_once() is True

    topic_detail = ed_tc.get(f"/api/v1/topics/{topic_id}").json()
    assert topic_detail["topic"]["status"] == "researched"
    assert len(topic_detail["research_brief"]["citations"]) == 1
    brief_id = topic_detail["research_brief"]["id"]

    # Verify research brief as reviewer
    verify_res = rev_tc.patch(
        f"/api/v1/research-briefs/{brief_id}/verify",
        headers=rev_hdrs,
        json={"fact_check_status": "verified"},
    )
    assert verify_res.status_code == 200
    assert verify_res.json()["research_brief"]["verified_by"] == "reviewer@test.local"

    # 3. Enqueue script draft & run worker
    scr_job = ed_tc.post(f"/api/v1/topics/{topic_id}/script", headers=ed_hdrs)
    assert scr_job.status_code == 202
    assert run_once() is True

    topic_detail = ed_tc.get(f"/api/v1/topics/{topic_id}").json()
    assert topic_detail["topic"]["status"] == "scripted"
    script_1 = topic_detail["scripts"][0]
    assert script_1["version_number"] == 1
    assert script_1["status"] == "pending_review"

    # Refreshing research on an already-scripted topic must NOT regress topic status to 'researched'
    ed_tc.post(f"/api/v1/topics/{topic_id}/research", headers=ed_hdrs)
    assert run_once() is True
    assert ed_tc.get(f"/api/v1/topics/{topic_id}").json()["topic"]["status"] == "scripted"

    # 4. Manual edit + request changes + AI revision
    patch_res = ed_tc.patch(
        f"/api/v1/scripts/{script_1['id']}",
        headers=ed_hdrs,
        json={"hook": "Edited sharper hook."},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["script"]["hook"] == "Edited sharper hook."

    chg_res = rev_tc.post(
        f"/api/v1/scripts/{script_1['id']}/request-changes",
        headers=rev_hdrs,
        json={"notes": "Add manufacturing cost context."},
    )
    assert chg_res.status_code == 200

    rev_job = ed_tc.post(f"/api/v1/scripts/{script_1['id']}/revise", headers=ed_hdrs)
    assert rev_job.status_code == 202
    assert run_once() is True

    scripts = ed_tc.get(f"/api/v1/topics/{topic_id}").json()["scripts"]
    assert len(scripts) == 2
    latest_script = scripts[0]
    assert latest_script["version_number"] == 2
    assert latest_script["parent_script_id"] == script_1["id"]

    # 5. Approve v2 + export Markdown + archive/restore preserving 'scripted'
    app_res = rev_tc.post(f"/api/v1/scripts/{latest_script['id']}/approve", headers=rev_hdrs)
    assert app_res.status_code == 200
    assert app_res.json()["script"]["approved_by"] == "reviewer@test.local"

    md_res = ed_tc.get(f"/api/v1/scripts/{latest_script['id']}/export?format=md")
    assert md_res.status_code == 200
    assert "# Solid-State Batteries Explained" in md_res.text

    arch_res = ed_tc.post(f"/api/v1/topics/{topic_id}/archive", headers=ed_hdrs)
    assert arch_res.json()["topic"]["status"] == "archived"
    assert arch_res.json()["topic"]["status_before_archive"] == "scripted"

    rest_res = ed_tc.post(f"/api/v1/topics/{topic_id}/restore", headers=ed_hdrs)
    assert rest_res.json()["topic"]["status"] == "scripted"

    # Audit logs & agent runs populated
    runs = ed_tc.get("/api/v1/agent-runs").json()["agent_runs"]
    assert len(runs) >= 4
    assert all(r["total_tokens"] == 360 for r in runs)
