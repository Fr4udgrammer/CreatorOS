from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from app.config import get_settings
from app.db import db
from app.middleware import get_client_ip, limiter
from app.schemas.auth import (
    ApiKeyCreateRequest,
    ChangePasswordRequest,
    LoginRequest,
    UserCreateRequest,
    UserUpdateRequest,
)
from app.security import (
    REFRESH_COOKIE_NAME,
    Principal,
    clear_auth_cookies,
    create_access_token,
    generate_api_key,
    generate_csrf_token,
    generate_refresh_token,
    get_current_principal,
    hash_password,
    hash_secret,
    require_roles,
    set_auth_cookies,
    verify_password,
)
from app.services.audit import record_audit

router = APIRouter(prefix="/api/v1", tags=["auth"])


def _public_user(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "tenant_id": str(row["tenant_id"]),
        "email": row["email"],
        "full_name": row["full_name"],
        "role": row["role"],
        "is_active": row["is_active"],
        "created_at": row["created_at"],
        "last_login_at": row.get("last_login_at"),
    }


@router.post("/auth/login")
@limiter.limit(lambda: get_settings().rate_limit_auth)
def login(request: Request, response: Response, body: LoginRequest) -> dict[str, Any]:
    settings = get_settings()
    ip = get_client_ip(request)
    ua = (request.headers.get("user-agent") or "")[:300]

    with db() as conn:
        user = conn.execute(
            """
            SELECT id, tenant_id, email, full_name, password_hash, role, is_active, created_at, last_login_at
            FROM users
            WHERE lower(email) = %s
            ORDER BY created_at ASC
            LIMIT 1
            """,
            (body.email,),
        ).fetchone()
        if not user or not user["is_active"] or not verify_password(body.password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password")

        refresh_raw, refresh_hash = generate_refresh_token()
        csrf_token = generate_csrf_token()
        expires_at = datetime.now(UTC) + timedelta(days=settings.refresh_token_ttl_days)
        conn.execute(
            """
            INSERT INTO user_sessions (
              id, tenant_id, user_id, refresh_token_hash, expires_at, user_agent, ip_address
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (str(uuid4()), user["tenant_id"], user["id"], refresh_hash, expires_at, ua, ip),
        )
        conn.execute("UPDATE users SET last_login_at = now() WHERE id = %s", (user["id"],))
        record_audit(
            conn,
            tenant_id=str(user["tenant_id"]),
            actor_type="user",
            actor_id=str(user["id"]),
            actor_label=user["email"],
            action="auth.login",
            entity_type="user",
            entity_id=str(user["id"]),
            ip_address=ip,
            request_id=request.headers.get("x-request-id"),
        )

    access_token = create_access_token(
        user_id=str(user["id"]),
        tenant_id=str(user["tenant_id"]),
        email=user["email"],
        role=user["role"],
    )
    set_auth_cookies(response, access_token=access_token, refresh_token=refresh_raw, csrf_token=csrf_token)
    return {"user": _public_user(user)}


@router.post("/auth/refresh")
@limiter.limit(lambda: get_settings().rate_limit_auth)
def refresh_session(request: Request, response: Response) -> dict[str, bool]:
    raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME)
    if not raw_refresh:
        raise HTTPException(status_code=401, detail="Missing refresh token")
    settings = get_settings()
    token_hash = hash_secret(raw_refresh)
    ip = get_client_ip(request)
    ua = (request.headers.get("user-agent") or "")[:300]

    revoked_reason: str | None = None
    with db() as conn:
        session = conn.execute(
            """
            SELECT s.id, s.tenant_id, s.user_id, s.expires_at, s.revoked_at,
                   u.email, u.role, u.is_active
            FROM user_sessions s
            JOIN users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
            WHERE s.refresh_token_hash = %s
            FOR UPDATE
            """,
            (token_hash,),
        ).fetchone()

        if not session:
            revoked_reason = "Session not found"
        elif session["revoked_at"] is not None:
            # Refresh token reuse detected — revoke all active sessions for this user.
            conn.execute(
                "UPDATE user_sessions SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL",
                (session["user_id"],),
            )
            revoked_reason = "Session revoked; please sign in again"
        elif session["expires_at"] <= datetime.now(UTC) or not session["is_active"]:
            conn.execute("UPDATE user_sessions SET revoked_at = now() WHERE id = %s", (session["id"],))
            revoked_reason = "Session expired; please sign in again"
        else:
            conn.execute("UPDATE user_sessions SET revoked_at = now() WHERE id = %s", (session["id"],))
            new_refresh_raw, new_refresh_hash = generate_refresh_token()
            csrf_token = generate_csrf_token()
            expires_at = datetime.now(UTC) + timedelta(days=settings.refresh_token_ttl_days)
            conn.execute(
                """
                INSERT INTO user_sessions (
                  id, tenant_id, user_id, refresh_token_hash, expires_at, user_agent, ip_address
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    str(uuid4()),
                    session["tenant_id"],
                    session["user_id"],
                    new_refresh_hash,
                    expires_at,
                    ua,
                    ip,
                ),
            )

    if revoked_reason is not None:
        clear_auth_cookies(response)
        raise HTTPException(status_code=401, detail=revoked_reason)

    assert session is not None

    access_token = create_access_token(
        user_id=str(session["user_id"]),
        tenant_id=str(session["tenant_id"]),
        email=session["email"],
        role=session["role"],
    )
    set_auth_cookies(
        response, access_token=access_token, refresh_token=new_refresh_raw, csrf_token=csrf_token
    )
    return {"ok": True}


@router.post("/auth/logout")
def logout(
    request: Request,
    response: Response,
    principal: Principal = Depends(get_current_principal),
) -> dict[str, bool]:
    raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME)
    with db() as conn:
        if raw_refresh:
            conn.execute(
                """
                UPDATE user_sessions SET revoked_at = now()
                WHERE refresh_token_hash = %s AND revoked_at IS NULL
                """,
                (hash_secret(raw_refresh),),
            )
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="auth.logout",
            entity_type=principal.actor_type,
            entity_id=principal.actor_id,
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    clear_auth_cookies(response)
    return {"ok": True}


@router.get("/auth/me")
def get_me(principal: Principal = Depends(get_current_principal)) -> dict[str, Any]:
    return {
        "principal": {
            "actor_type": principal.actor_type,
            "actor_id": principal.actor_id,
            "tenant_id": principal.tenant_id,
            "role": principal.role,
            "label": principal.label,
            "email": principal.email,
        }
    }


@router.post("/auth/change-password")
def change_password(
    request: Request,
    response: Response,
    body: ChangePasswordRequest,
    principal: Principal = Depends(get_current_principal),
) -> dict[str, bool]:
    if principal.actor_type != "user":
        raise HTTPException(status_code=400, detail="Only user accounts can change passwords")
    settings = get_settings()
    with db() as conn:
        user = conn.execute(
            "SELECT id, email, role, password_hash FROM users WHERE id = %s AND tenant_id = %s",
            (principal.actor_id, principal.tenant_id),
        ).fetchone()
        if not user or not verify_password(body.current_password, user["password_hash"]):
            raise HTTPException(status_code=400, detail="Current password is incorrect")

        conn.execute(
            "UPDATE users SET password_hash = %s WHERE id = %s AND tenant_id = %s",
            (hash_password(body.new_password), principal.actor_id, principal.tenant_id),
        )
        conn.execute(
            "UPDATE user_sessions SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL",
            (principal.actor_id,),
        )
        refresh_raw, refresh_hash = generate_refresh_token()
        csrf_token = generate_csrf_token()
        expires_at = datetime.now(UTC) + timedelta(days=settings.refresh_token_ttl_days)
        conn.execute(
            """
            INSERT INTO user_sessions (
              id, tenant_id, user_id, refresh_token_hash, expires_at, user_agent, ip_address
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                str(uuid4()),
                principal.tenant_id,
                principal.actor_id,
                refresh_hash,
                expires_at,
                (request.headers.get("user-agent") or "")[:300],
                get_client_ip(request),
            ),
        )
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type="user",
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="auth.password_changed",
            entity_type="user",
            entity_id=principal.actor_id,
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )

    access_token = create_access_token(
        user_id=principal.actor_id,
        tenant_id=principal.tenant_id,
        email=user["email"],
        role=user["role"],
    )
    set_auth_cookies(response, access_token=access_token, refresh_token=refresh_raw, csrf_token=csrf_token)
    return {"ok": True}


@router.get("/admin/users")
def list_users(principal: Principal = Depends(require_roles("admin"))) -> dict[str, Any]:
    with db() as conn:
        rows = conn.execute(
            """
            SELECT id, tenant_id, email, full_name, role, is_active, created_at, last_login_at
            FROM users
            WHERE tenant_id = %s
            ORDER BY created_at ASC
            """,
            (principal.tenant_id,),
        ).fetchall()
    return {"users": rows}


@router.post("/admin/users", status_code=201)
def create_user(
    request: Request,
    body: UserCreateRequest,
    principal: Principal = Depends(require_roles("admin")),
) -> dict[str, Any]:
    with db() as conn:
        existing = conn.execute(
            "SELECT id FROM users WHERE tenant_id = %s AND lower(email) = %s",
            (principal.tenant_id, body.email),
        ).fetchone()
        if existing:
            raise HTTPException(status_code=409, detail="A user with this email already exists")
        user_id = str(uuid4())
        user = conn.execute(
            """
            INSERT INTO users (id, tenant_id, email, full_name, password_hash, role, is_active)
            VALUES (%s, %s, %s, %s, %s, %s, true)
            RETURNING id, tenant_id, email, full_name, role, is_active, created_at, last_login_at
            """,
            (
                user_id,
                principal.tenant_id,
                body.email,
                body.full_name.strip(),
                hash_password(body.password),
                body.role,
            ),
        ).fetchone()
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="user.created",
            entity_type="user",
            entity_id=user_id,
            metadata={"email": body.email, "role": body.role},
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"user": user}


@router.patch("/admin/users/{user_id}")
def update_user(
    user_id: UUID,
    request: Request,
    body: UserUpdateRequest,
    principal: Principal = Depends(require_roles("admin")),
) -> dict[str, Any]:
    if str(user_id) == principal.actor_id and body.is_active is False:
        raise HTTPException(status_code=400, detail="You cannot deactivate your own account")
    with db() as conn:
        current = conn.execute(
            "SELECT * FROM users WHERE id = %s AND tenant_id = %s",
            (str(user_id), principal.tenant_id),
        ).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail="User not found")
        updated = conn.execute(
            """
            UPDATE users
            SET full_name = %s,
                role = %s,
                is_active = %s
            WHERE id = %s AND tenant_id = %s
            RETURNING id, tenant_id, email, full_name, role, is_active, created_at, last_login_at
            """,
            (
                body.full_name.strip() if body.full_name is not None else current["full_name"],
                body.role if body.role is not None else current["role"],
                body.is_active if body.is_active is not None else current["is_active"],
                str(user_id),
                principal.tenant_id,
            ),
        ).fetchone()
        if body.is_active is False:
            conn.execute(
                "UPDATE user_sessions SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL",
                (str(user_id),),
            )
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="user.updated",
            entity_type="user",
            entity_id=str(user_id),
            metadata=body.model_dump(exclude_none=True),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"user": updated}


@router.get("/admin/api-keys")
def list_api_keys(principal: Principal = Depends(require_roles("admin"))) -> dict[str, Any]:
    with db() as conn:
        rows = conn.execute(
            """
            SELECT id, tenant_id, name, key_prefix, role, last_used_at, expires_at, revoked_at, created_at
            FROM api_keys
            WHERE tenant_id = %s
            ORDER BY created_at DESC
            """,
            (principal.tenant_id,),
        ).fetchall()
    return {"api_keys": rows}


@router.post("/admin/api-keys", status_code=201)
def create_api_key_endpoint(
    request: Request,
    body: ApiKeyCreateRequest,
    principal: Principal = Depends(require_roles("admin")),
) -> dict[str, Any]:
    raw_key, prefix, key_hash = generate_api_key()
    key_id = str(uuid4())
    created_by = principal.actor_id if principal.actor_type == "user" else None
    with db() as conn:
        row = conn.execute(
            """
            INSERT INTO api_keys (
              id, tenant_id, created_by_user_id, name, key_prefix, key_hash, role, expires_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id, tenant_id, name, key_prefix, role, last_used_at, expires_at, revoked_at, created_at
            """,
            (
                key_id,
                principal.tenant_id,
                created_by,
                body.name.strip(),
                prefix,
                key_hash,
                body.role,
                body.expires_at,
            ),
        ).fetchone()
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="api_key.created",
            entity_type="api_key",
            entity_id=key_id,
            metadata={"name": body.name.strip(), "role": body.role, "prefix": prefix},
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"api_key": row, "raw_key": raw_key}


@router.delete("/admin/api-keys/{key_id}")
def revoke_api_key(
    key_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin")),
) -> dict[str, Any]:
    with db() as conn:
        row = conn.execute(
            """
            UPDATE api_keys
            SET revoked_at = now()
            WHERE id = %s AND tenant_id = %s AND revoked_at IS NULL
            RETURNING id, name, key_prefix, revoked_at
            """,
            (str(key_id), principal.tenant_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Active API key not found")
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="api_key.revoked",
            entity_type="api_key",
            entity_id=str(key_id),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"revoked": True, "api_key": row}
