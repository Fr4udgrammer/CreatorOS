from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.db import db, jsonb
from app.schemas.production import ProductionPlan, ProductionShot
from app.worker import run_once
from tests.conftest import install_fake_openai


def test_production_handoff_ssrf_and_ready_to_render(
    editor_client: tuple[TestClient, dict[str, str]],
    reviewer_client: tuple[TestClient, dict[str, str]],
    clean_db: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ed_tc, ed_hdrs = editor_client
    rev_tc, rev_hdrs = reviewer_client

    topic_id = str(uuid4())
    pending_script_id = str(uuid4())
    approved_script_id = str(uuid4())

    with db() as conn:
        conn.execute(
            """
            INSERT INTO topics (id, tenant_id, channel_id, title, angle, status)
            VALUES (%s, %s, %s, 'Chip Fabrication', 'EUV Lithography', 'scripted')
            """,
            (topic_id, clean_db["tenant_id"], clean_db["channel_id"]),
        )
        conn.execute(
            """
            INSERT INTO scripts (id, tenant_id, topic_id, title, hook, outline, narration, status)
            VALUES (%s, %s, %s, 'Pending Script', 'Hook', %s, 'Narration', 'pending_review')
            """,
            (pending_script_id, clean_db["tenant_id"], topic_id, jsonb([])),
        )
        conn.execute(
            """
            INSERT INTO scripts (
              id, tenant_id, topic_id, title, hook, outline, narration, status, approved_by
            )
            VALUES (%s, %s, %s, 'Approved Script', 'Hook', %s, 'Narration', 'approved', 'reviewer@test.local')
            """,
            (approved_script_id, clean_db["tenant_id"], topic_id, jsonb([])),
        )

    # Guardrail: cannot start production from unapproved script
    blocked = ed_tc.post(f"/api/v1/scripts/{pending_script_id}/production-project", headers=ed_hdrs)
    assert blocked.status_code == 409

    proj_res = ed_tc.post(f"/api/v1/scripts/{approved_script_id}/production-project", headers=ed_hdrs)
    assert proj_res.status_code == 200
    project_id = proj_res.json()["production_project"]["id"]

    # Generate 2-scene shot plan via worker
    def fake_plan(**_kwargs):
        return SimpleNamespace(
            output_parsed=ProductionPlan(
                shots=[
                    ProductionShot(
                        section="Intro",
                        narration_cue="Inside a cleanroom",
                        visual_brief="Wide shot of wafer fab",
                        suggested_asset_type="video",
                        duration_seconds=12,
                    ),
                    ProductionShot(
                        section="Optics",
                        narration_cue="Tin droplets hit by laser",
                        visual_brief="Diagram of EUV mirror train",
                        suggested_asset_type="animation",
                        duration_seconds=20,
                    ),
                ]
            ),
            output=[],
            usage=SimpleNamespace(input_tokens=50, output_tokens=80, total_tokens=130),
        )

    install_fake_openai(monkeypatch, fake_plan)
    plan_job = ed_tc.post(f"/api/v1/video-projects/{project_id}/plan", headers=ed_hdrs)
    assert plan_job.status_code == 202
    assert run_once() is True

    # SSRF validation blocks localhost and metadata/private IPs
    for bad_url in [
        "http://127.0.0.1:8000/secret",
        "http://169.254.169.254/latest/meta-data/",
        "https://localhost/internal",
        "http://10.0.0.5/media.mp4",
    ]:
        bad = ed_tc.post(
            f"/api/v1/video-projects/{project_id}/assets",
            headers=ed_hdrs,
            json={
                "scene_number": 1,
                "asset_type": "video",
                "source_url": bad_url,
                "creator": "Internal",
                "license_name": "CC0",
            },
        )
        assert bad.status_code == 422

    # Add assets for scenes 1 & 2
    a1 = ed_tc.post(
        f"/api/v1/video-projects/{project_id}/assets",
        headers=ed_hdrs,
        json={
            "scene_number": 1,
            "asset_type": "video",
            "source_url": "https://pexels.com/video/123",
            "creator": "Studio A",
            "license_name": "Pexels License",
        },
    ).json()["asset"]["id"]

    a2 = ed_tc.post(
        f"/api/v1/video-projects/{project_id}/assets",
        headers=ed_hdrs,
        json={
            "scene_number": 2,
            "asset_type": "animation",
            "source_url": "https://commons.wikimedia.org/wiki/File:EUV.svg",
            "creator": "Author B",
            "license_name": "CC BY 4.0",
            "attribution": "Author B via Wikimedia",
        },
    ).json()["asset"]["id"]

    # Verify scene 1 -> still assets_pending
    v1 = rev_tc.post(f"/api/v1/assets/{a1}/verify-license", headers=rev_hdrs).json()
    assert v1["project_status"] == "assets_pending"

    # Verify scene 2 -> transitions to ready_to_render!
    v2 = rev_tc.post(f"/api/v1/assets/{a2}/verify-license", headers=rev_hdrs).json()
    assert v2["project_status"] == "ready_to_render"

    # CSV manifest export works
    csv_res = ed_tc.get(f"/api/v1/video-projects/{project_id}/manifest?format=csv")
    assert csv_res.status_code == 200
    assert "Pexels License" in csv_res.text
    assert "Author B via Wikimedia" in csv_res.text
