from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from alembic import command
from alembic.config import Config

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("OPENAI_API_KEY", "sk-test-key-for-ci")
os.environ.setdefault("JWT_SECRET_KEY", "test-jwt-secret-key-at-least-32-chars-long")
os.environ.setdefault("API_KEY_PEPPER", "test-pepper-secret-at-least-16-chars")
os.environ.setdefault("COOKIE_SECURE", "false")

from app.config import get_settings  # noqa: E402
from app.db import close_pool, db, init_pool  # noqa: E402
from app.main import create_app  # noqa: E402
from app.middleware import limiter  # noqa: E402
from app.security import generate_api_key, hash_password  # noqa: E402
from app.services import openai_service  # noqa: E402

TENANT_ID = "00000000-0000-0000-0000-000000000001"
CHANNEL_ID = "00000000-0000-0000-0000-000000000001"


@pytest.fixture(scope="session", autouse=True)
def migrated_database() -> Iterator[None]:
    get_settings.cache_clear()
    alembic_ini = Path(__file__).resolve().parents[1] / "alembic.ini"
    cfg = Config(str(alembic_ini))
    command.upgrade(cfg, "head")
    init_pool()
    try:
        yield
    finally:
        close_pool()


@pytest.fixture(autouse=True)
def clean_db() -> Iterator[dict[str, str]]:
    get_settings.cache_clear()
    limiter._storage.reset()
    openai_service.reset_openai_client()
    with db() as conn:
        conn.execute(
            """
            TRUNCATE TABLE
              audit_logs, agent_runs, jobs, approval_events, assets, video_projects,
              scripts, research_briefs, topics, channels, ai_provider_configs,
              api_keys, user_sessions, users, tenants
            RESTART IDENTITY CASCADE
            """
        )
        conn.execute(
            "INSERT INTO tenants (id, name, slug) VALUES (%s, 'Test Studio', 'default')",
            (TENANT_ID,),
        )
        conn.execute(
            """
            INSERT INTO channels (id, tenant_id, name, language, niche, audience)
            VALUES (%s, %s, 'Future Explained', 'en', 'Tech & Science', 'Curious adults')
            """,
            (CHANNEL_ID, TENANT_ID),
        )

        admin_id = str(uuid4())
        editor_id = str(uuid4())
        reviewer_id = str(uuid4())
        pw_hash = hash_password("StrongPass123!")

        for uid, email, role in [
            (admin_id, "admin@test.local", "admin"),
            (editor_id, "editor@test.local", "editor"),
            (reviewer_id, "reviewer@test.local", "reviewer"),
        ]:
            conn.execute(
                """
                INSERT INTO users (id, tenant_id, email, full_name, password_hash, role, is_active)
                VALUES (%s, %s, %s, %s, %s, %s, true)
                """,
                (uid, TENANT_ID, email, role.title(), pw_hash, role),
            )

        raw_key, prefix, key_hash = generate_api_key()
        conn.execute(
            """
            INSERT INTO api_keys (id, tenant_id, created_by_user_id, name, key_prefix, key_hash, role)
            VALUES (%s, %s, %s, 'n8n-test', %s, %s, 'editor')
            """,
            (str(uuid4()), TENANT_ID, admin_id, prefix, key_hash),
        )

    yield {
        "tenant_id": TENANT_ID,
        "channel_id": CHANNEL_ID,
        "admin_id": admin_id,
        "editor_id": editor_id,
        "reviewer_id": reviewer_id,
        "api_key": raw_key,
    }


@pytest.fixture()
def client() -> Iterator[TestClient]:
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def login_as(tc: TestClient, email: str, password: str = "StrongPass123!") -> str:
    res = tc.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    csrf = tc.cookies.get("cos_csrf")
    assert csrf
    return csrf


@pytest.fixture()
def admin_client() -> Iterator[tuple[TestClient, dict[str, str]]]:
    with TestClient(create_app()) as tc:
        csrf = login_as(tc, "admin@test.local")
        yield tc, {"X-CSRF-Token": csrf}


@pytest.fixture()
def editor_client() -> Iterator[tuple[TestClient, dict[str, str]]]:
    with TestClient(create_app()) as tc:
        csrf = login_as(tc, "editor@test.local")
        yield tc, {"X-CSRF-Token": csrf}


@pytest.fixture()
def reviewer_client() -> Iterator[tuple[TestClient, dict[str, str]]]:
    with TestClient(create_app()) as tc:
        csrf = login_as(tc, "reviewer@test.local")
        yield tc, {"X-CSRF-Token": csrf}


class FakeOpenAIResponses:
    def __init__(self, handler):
        self._handler = handler

    def parse(self, **kwargs):
        return self._handler(**kwargs)


def install_fake_openai(monkeypatch: pytest.MonkeyPatch, handler) -> None:
    fake_client = SimpleNamespace(responses=FakeOpenAIResponses(handler))
    monkeypatch.setattr(openai_service, "get_openai_client", lambda: fake_client)
