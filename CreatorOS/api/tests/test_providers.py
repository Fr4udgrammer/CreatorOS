from __future__ import annotations

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import db
from app.services import openai_service
from app.worker import run_once


def test_provider_encryption_crud_and_ssrf_guard(
    editor_client: tuple[TestClient, dict[str, str]],
    reviewer_client: tuple[TestClient, dict[str, str]],
) -> None:
    ed_tc, ed_hdrs = editor_client
    rev_tc, rev_hdrs = reviewer_client

    # Reviewer cannot manage AI providers
    assert (
        rev_tc.post(
            "/api/v1/ai-providers",
            headers=rev_hdrs,
            json={
                "provider": "gemini",
                "display_name": "Blocked",
                "model_name": "gemini-2.5-flash",
                "api_key": "AIzaSyTestSecretKey12345",
            },
        ).status_code
        == 403
    )

    # Link-local cloud metadata IP must be blocked even on Ollama/custom base URLs
    bad_url = ed_tc.post(
        "/api/v1/ai-providers",
        headers=ed_hdrs,
        json={
            "provider": "ollama",
            "display_name": "Metadata SSRF",
            "model_name": "llama3.1:8b",
            "base_url": "http://169.254.169.254/latest",
        },
    )
    assert bad_url.status_code == 422

    # Local Ollama without API key succeeds
    ollama_res = ed_tc.post(
        "/api/v1/ai-providers",
        headers=ed_hdrs,
        json={
            "provider": "ollama",
            "display_name": "Local Ollama",
            "model_name": "llama3.1:8b",
            "base_url": "http://host.docker.internal:11434",
            "is_default": True,
        },
    )
    assert ollama_res.status_code == 201
    ollama_id = ollama_res.json()["provider"]["id"]
    assert ollama_res.json()["provider"]["has_api_key"] is False

    # Gemini key is stored encrypted and masked in API responses
    raw_gemini_key = "AIzaSyRealSecretKey998877"
    gemini_res = ed_tc.post(
        "/api/v1/ai-providers",
        headers=ed_hdrs,
        json={
            "provider": "gemini",
            "display_name": "Gemini Flash",
            "model_name": "gemini-2.5-flash",
            "api_key": raw_gemini_key,
            "is_default": True,
        },
    )
    assert gemini_res.status_code == 201
    gemini_data = gemini_res.json()["provider"]
    gemini_id = gemini_data["id"]
    assert gemini_data["has_api_key"] is True
    assert raw_gemini_key not in json.dumps(gemini_data)
    assert gemini_data["key_hint"].startswith("AIza")

    with db() as conn:
        row = conn.execute(
            "SELECT encrypted_api_key, is_default FROM ai_provider_configs WHERE id = %s",
            (gemini_id,),
        ).fetchone()
        ollama_row = conn.execute(
            "SELECT is_default FROM ai_provider_configs WHERE id = %s",
            (ollama_id,),
        ).fetchone()
    assert row is not None and row["encrypted_api_key"] != raw_gemini_key
    assert row["is_default"] is True
    assert ollama_row is not None and ollama_row["is_default"] is False

    # Updating model_name without sending api_key keeps encrypted key intact
    patch_res = ed_tc.patch(
        f"/api/v1/ai-providers/{gemini_id}",
        headers=ed_hdrs,
        json={"model_name": "gemini-2.5-pro"},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["provider"]["model_name"] == "gemini-2.5-pro"
    assert patch_res.json()["provider"]["has_api_key"] is True

    # Listing never leaks raw secrets
    listed = ed_tc.get("/api/v1/ai-providers")
    assert listed.status_code == 200
    assert raw_gemini_key not in listed.text

    assert ed_tc.delete(f"/api/v1/ai-providers/{ollama_id}", headers=ed_hdrs).status_code == 200


def test_gemini_claude_and_ollama_dispatch_and_worker(
    editor_client: tuple[TestClient, dict[str, str]],
    clean_db: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ed_tc, ed_hdrs = editor_client

    # Even with empty .env OPENAI_API_KEY, user-configured providers allow generation
    monkeypatch.setenv("OPENAI_API_KEY", "")
    get_settings.cache_clear()

    no_prov = ed_tc.post(
        "/api/v1/topics/generate",
        headers=ed_hdrs,
        json={
            "channel_id": clean_db["channel_id"],
            "niche": "AI & Science",
            "audience": "Adults",
            "count": 1,
        },
    )
    assert no_prov.status_code == 503

    gem_id = ed_tc.post(
        "/api/v1/ai-providers",
        headers=ed_hdrs,
        json={
            "provider": "gemini",
            "display_name": "My Gemini",
            "model_name": "gemini-2.5-flash",
            "api_key": "AIzaSyMockKey123456",
            "is_default": True,
        },
    ).json()["provider"]["id"]

    claude_id = ed_tc.post(
        "/api/v1/ai-providers",
        headers=ed_hdrs,
        json={
            "provider": "anthropic",
            "display_name": "My Claude",
            "model_name": "claude-sonnet-4-20250514",
            "api_key": "sk-ant-mock-123456",
            "is_default": False,
        },
    ).json()["provider"]["id"]

    ollama_id = ed_tc.post(
        "/api/v1/ai-providers",
        headers=ed_hdrs,
        json={
            "provider": "ollama",
            "display_name": "Local Llama",
            "model_name": "llama3.1:8b",
            "base_url": "http://host.docker.internal:11434",
            "is_default": False,
        },
    ).json()["provider"]["id"]

    class FakeHttpClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url: str, headers: dict | None = None, json: dict | None = None):
            req = httpx.Request("POST", url)
            if "generativelanguage.googleapis.com" in url:
                payload = {
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "text": (
                                            '{"topics":[{"title":"Gemini Topic","angle":"Angle",'
                                            '"audience_promise":"Promise","rationale":"Why","priority_score":8.5}]}'
                                        )
                                    }
                                ]
                            }
                        }
                    ],
                    "usageMetadata": {
                        "promptTokenCount": 10,
                        "candidatesTokenCount": 20,
                        "totalTokenCount": 30,
                    },
                }
                return httpx.Response(200, request=req, json=payload)

            if "api.anthropic.com" in url:
                payload = {
                    "content": [
                        {
                            "type": "tool_use",
                            "name": "emit_structured_output",
                            "input": {
                                "summary": "Claude research summary.",
                                "key_facts": [],
                                "source_leads": [],
                                "uncertainty_notes": [],
                            },
                        },
                        {
                            "type": "web_search_tool_result",
                            "content": [
                                {"type": "web_search_result", "title": "MIT Study", "url": "https://mit.edu/study"}
                            ],
                        },
                    ],
                    "usage": {"input_tokens": 40, "output_tokens": 60},
                }
                return httpx.Response(200, request=req, json=payload)

            if "/api/chat" in url:
                payload = {
                    "message": {"content": '{"ok": true}'},
                    "prompt_eval_count": 5,
                    "eval_count": 5,
                }
                return httpx.Response(200, request=req, json=payload)

            raise AssertionError(f"Unexpected URL {url}")

    monkeypatch.setattr(openai_service.httpx, "Client", FakeHttpClient)

    # 1. Generate topic using Gemini
    job_res = ed_tc.post(
        "/api/v1/topics/generate",
        headers=ed_hdrs,
        json={
            "channel_id": clean_db["channel_id"],
            "niche": "AI & Science",
            "audience": "Adults",
            "count": 1,
            "provider_config_id": gem_id,
        },
    )
    assert job_res.status_code == 202
    job_id = job_res.json()["job"]["id"]
    assert job_res.json()["job"]["provider_name"] == "gemini"
    assert run_once() is True

    topic_id = ed_tc.get(f"/api/v1/jobs/{job_id}").json()["job"]["result"]["topic_ids"][0]

    # 2. Run research explicitly with Claude
    res_job = ed_tc.post(
        f"/api/v1/topics/{topic_id}/research",
        headers=ed_hdrs,
        json={"provider_config_id": claude_id},
    )
    assert res_job.status_code == 202
    assert res_job.json()["job"]["provider_name"] == "anthropic"
    assert run_once() is True

    detail = ed_tc.get(f"/api/v1/topics/{topic_id}").json()
    assert detail["research_brief"]["summary"] == "Claude research summary."
    assert detail["research_brief"]["citations"][0]["url"] == "https://mit.edu/study"
    assert detail["research_brief"]["model_name"] == "claude-sonnet-4-20250514"

    # 3. Test Ollama connectivity endpoint
    test_res = ed_tc.post(f"/api/v1/ai-providers/{ollama_id}/test", headers=ed_hdrs)
    assert test_res.status_code == 200
    assert test_res.json()["result"]["ok"] is True
    assert test_res.json()["result"]["provider"] == "ollama"

    # Restore env for subsequent tests
    get_settings.cache_clear()


def test_discover_provider_models_and_ssrf_guard(
    editor_client: tuple[TestClient, dict[str, str]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ed_tc, ed_hdrs = editor_client

    # SSRF guard blocks link-local metadata IP on model discovery too
    bad = ed_tc.post(
        "/api/v1/ai-providers/models",
        headers=ed_hdrs,
        json={"provider": "ollama", "base_url": "http://169.254.169.254/latest"},
    )
    assert bad.status_code == 422

    # Key-required providers fail cleanly when no key is supplied
    missing_key = ed_tc.post(
        "/api/v1/ai-providers/models",
        headers=ed_hdrs,
        json={"provider": "gemini", "api_key": ""},
    )
    assert missing_key.status_code == 422

    class FakeModelClient:
        def __init__(self, *args: object, **kwargs: object) -> None:
            pass

        def __enter__(self) -> FakeModelClient:
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def get(self, url: str, headers: dict[str, str] | None = None) -> httpx.Response:
            req = httpx.Request("GET", url)
            if url == "https://openrouter.ai/api/v1/models":
                return httpx.Response(
                    200,
                    request=req,
                    json={
                        "data": [
                            {"id": "openai/gpt-4.1-mini"},
                            {"id": "anthropic/claude-sonnet-4"},
                            {"id": "qwen/qwen3-32b"},
                        ]
                    },
                )
            if url == "http://host.docker.internal:11434/api/tags":
                return httpx.Response(
                    200,
                    request=req,
                    json={"models": [{"name": "llama3.1:8b"}, {"name": "qwen2.5:14b"}]},
                )
            raise AssertionError(f"Unexpected URL {url}")

    monkeypatch.setattr(openai_service.httpx, "Client", FakeModelClient)

    compat_res = ed_tc.post(
        "/api/v1/ai-providers/models",
        headers=ed_hdrs,
        json={
            "provider": "openai_compatible",
            "base_url": "https://openrouter.ai/api/v1",
            "api_key": "sk-or-test",
        },
    )
    assert compat_res.status_code == 200
    assert compat_res.json()["models"] == [
        "openai/gpt-4.1-mini",
        "anthropic/claude-sonnet-4",
        "qwen/qwen3-32b",
    ]

    ollama_res = ed_tc.post(
        "/api/v1/ai-providers/models",
        headers=ed_hdrs,
        json={"provider": "ollama", "base_url": "http://host.docker.internal:11434"},
    )
    assert ollama_res.status_code == 200
    assert ollama_res.json()["models"] == ["llama3.1:8b", "qwen2.5:14b"]
