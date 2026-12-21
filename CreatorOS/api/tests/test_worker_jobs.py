from __future__ import annotations

from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from openai import RateLimitError

from app.db import db
from app.schemas.topics import GeneratedTopic, TopicResults
from app.services import openai_service
from app.worker import claim_next_job, process_job, run_once
from tests.conftest import install_fake_openai


def test_transient_openai_error_requeues_with_backoff(
    editor_client: tuple[TestClient, dict[str, str]],
    clean_db: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ed_tc, ed_hdrs = editor_client
    res = ed_tc.post(
        "/api/v1/topics/generate",
        headers=ed_hdrs,
        json={"channel_id": clean_db["channel_id"], "niche": "Physics", "audience": "Adults", "count": 1},
    )
    job_id = res.json()["job"]["id"]

    def rate_limited(**_kwargs):
        req = httpx.Request("POST", "https://api.openai.com/v1/responses")
        resp = httpx.Response(429, request=req)
        raise RateLimitError("Rate limit hit", response=resp, body=None)

    install_fake_openai(monkeypatch, rate_limited)
    assert run_once() is True

    job = ed_tc.get(f"/api/v1/jobs/{job_id}").json()["job"]
    assert job["status"] == "queued"
    assert job["attempts"] == 1
    assert "Rate limit hit" in job["error_message"]


def test_cancel_running_job_prevents_db_commit(
    editor_client: tuple[TestClient, dict[str, str]],
    clean_db: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ed_tc, ed_hdrs = editor_client
    res = ed_tc.post(
        "/api/v1/topics/generate",
        headers=ed_hdrs,
        json={"channel_id": clean_db["channel_id"], "niche": "Energy", "audience": "Adults", "count": 1},
    )
    job_id = res.json()["job"]["id"]

    job = claim_next_job()
    assert job is not None

    # Simulate user requesting cancellation while the OpenAI call is in flight
    def fake_slow_parse(**_kwargs):
        ed_tc.post(f"/api/v1/jobs/{job_id}/cancel", headers=ed_hdrs)
        return SimpleNamespace(
            output_parsed=TopicResults(
                topics=[GeneratedTopic(title="Should Be Discarded", angle="A", priority_score=5.0)]
            ),
            output=[],
            usage=None,
        )

    fake_client = type("C", (), {"responses": type("R", (), {"parse": staticmethod(fake_slow_parse)})()})()
    monkeypatch.setattr(openai_service, "get_openai_client", lambda: fake_client)

    process_job(job)

    final_job = ed_tc.get(f"/api/v1/jobs/{job_id}").json()["job"]
    assert final_job["status"] == "cancelled"
    with db() as conn:
        topics = conn.execute("SELECT * FROM topics").fetchall()
    assert topics == []
