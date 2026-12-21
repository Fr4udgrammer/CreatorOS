from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import Settings
from tests.conftest import login_as


def test_unauthenticated_requests_rejected(client: TestClient, clean_db: dict[str, str]) -> None:
    assert client.get("/health/live").status_code == 200
    assert client.get("/health/ready").status_code == 200
    assert client.get("/api/v1/channels").status_code == 401
    assert client.get(f"/api/v1/topics?channel_id={clean_db['channel_id']}").status_code == 401


def test_security_headers_and_request_id(client: TestClient) -> None:
    res = client.get("/health/live", headers={"X-Request-ID": "trace-123"})
    assert res.status_code == 200
    assert res.headers["x-request-id"] == "trace-123"
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["x-frame-options"] == "DENY"
    assert "default-src 'self'" in res.headers["content-security-policy"]


def test_login_csrf_refresh_rotation_and_reuse_detection(
    client: TestClient, clean_db: dict[str, str]
) -> None:
    csrf = login_as(client, "editor@test.local")

    # Mutating request without CSRF header must fail with 403
    no_csrf = client.post(
        "/api/v1/channels",
        json={"name": "No CSRF", "language": "en", "niche": "Science"},
    )
    assert no_csrf.status_code == 403

    # With CSRF header it succeeds
    ok_res = client.post(
        "/api/v1/channels",
        headers={"X-CSRF-Token": csrf},
        json={"name": "With CSRF", "language": "en", "niche": "Science"},
    )
    assert ok_res.status_code == 201

    # Capture original refresh cookie before rotating
    old_refresh = client.cookies.get("cos_refresh")
    assert old_refresh

    refreshed = client.post("/api/v1/auth/refresh")
    assert refreshed.status_code == 200
    new_refresh = client.cookies.get("cos_refresh")
    assert new_refresh and new_refresh != old_refresh

    # Reusing the old rotated refresh token must fail and revoke the active chain
    client.cookies.set("cos_refresh", old_refresh)
    reused = client.post("/api/v1/auth/refresh")
    assert reused.status_code == 401

    # Even the previously valid new_refresh is now revoked due to reuse detection
    client.cookies.set("cos_refresh", new_refresh)
    after_reuse = client.post("/api/v1/auth/refresh")
    assert after_reuse.status_code == 401


def test_rbac_and_api_key_lifecycle(
    admin_client: tuple[TestClient, dict[str, str]],
    reviewer_client: tuple[TestClient, dict[str, str]],
    client: TestClient,
    clean_db: dict[str, str],
) -> None:
    admin_tc, admin_hdrs = admin_client
    rev_tc, rev_hdrs = reviewer_client

    # Reviewer cannot access admin endpoints or create channels
    assert rev_tc.get("/api/v1/admin/users").status_code == 403
    assert (
        rev_tc.post(
            "/api/v1/channels",
            headers=rev_hdrs,
            json={"name": "Blocked", "language": "en", "niche": "Tech"},
        ).status_code
        == 403
    )

    # Admin creates and revokes an API key
    created = admin_tc.post(
        "/api/v1/admin/api-keys",
        headers=admin_hdrs,
        json={"name": "ci-n8n", "role": "editor"},
    )
    assert created.status_code == 201
    raw_key = created.json()["raw_key"]
    key_id = created.json()["api_key"]["id"]

    fresh_tc = TestClient(admin_tc.app)
    assert fresh_tc.get("/api/v1/channels", headers={"X-API-Key": raw_key}).status_code == 200

    revoked = admin_tc.delete(f"/api/v1/admin/api-keys/{key_id}", headers=admin_hdrs)
    assert revoked.status_code == 200
    assert fresh_tc.get("/api/v1/channels", headers={"X-API-Key": raw_key}).status_code == 401


def test_production_config_rejects_weak_secrets() -> None:
    import pytest

    with pytest.raises(ValueError, match="JWT_SECRET_KEY"):
        Settings(app_env="production", jwt_secret_key="short", api_key_pepper="a" * 32)
