from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import secrets
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from urllib.parse import urlparse
from uuid import UUID

import jwt
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import Depends, HTTPException, Request, Response
from pwdlib import PasswordHash

from app.config import get_settings
from app.db import db
from app.logging_config import actor_var, tenant_id_var

Role = Literal["admin", "editor", "reviewer"]

ACCESS_COOKIE_NAME = "cos_access"
REFRESH_COOKIE_NAME = "cos_refresh"
CSRF_COOKIE_NAME = "cos_csrf"
UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}

_password_hasher = PasswordHash.recommended()
_FORBIDDEN_HOSTNAMES = {"localhost", "localhost.localdomain", "ip6-localhost"}
_FORBIDDEN_SUFFIXES = (".localhost", ".local", ".internal", ".arpa")


@dataclass(frozen=True, slots=True)
class Principal:
    actor_type: Literal["user", "api_key"]
    actor_id: str
    tenant_id: str
    role: Role
    label: str
    email: str | None = None


def hash_password(password: str) -> str:
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _password_hasher.verify(password, password_hash)
    except Exception:
        return False


def hash_secret(raw_value: str) -> str:
    settings = get_settings()
    return hmac.new(
        settings.api_key_pepper.encode("utf-8"),
        raw_value.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def generate_api_key() -> tuple[str, str, str]:
    prefix = f"cos_live_{secrets.token_hex(4)}"
    secret_part = secrets.token_urlsafe(32)
    raw_key = f"{prefix}.{secret_part}"
    return raw_key, prefix, hash_secret(raw_key)


def generate_refresh_token() -> tuple[str, str]:
    raw = secrets.token_urlsafe(48)
    return raw, hash_secret(raw)


def generate_csrf_token() -> str:
    return secrets.token_urlsafe(32)


def create_access_token(*, user_id: str, tenant_id: str, email: str, role: Role) -> str:
    settings = get_settings()
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": user_id,
        "tid": tenant_id,
        "email": email,
        "role": role,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.access_token_ttl_minutes)).timestamp()),
        "typ": "access",
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm="HS256")


def decode_access_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.jwt_secret_key, algorithms=["HS256"])
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired session token") from exc
    if payload.get("typ") != "access":
        raise HTTPException(status_code=401, detail="Invalid token type")
    return payload


def set_auth_cookies(
    response: Response,
    *,
    access_token: str,
    refresh_token: str,
    csrf_token: str,
) -> None:
    settings = get_settings()
    access_max_age = settings.access_token_ttl_minutes * 60
    refresh_max_age = settings.refresh_token_ttl_days * 86400

    response.set_cookie(
        key=ACCESS_COOKIE_NAME,
        value=access_token,
        max_age=access_max_age,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        max_age=refresh_max_age,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/api/v1/auth",
    )
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        max_age=refresh_max_age,
        httponly=False,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


def clear_auth_cookies(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(ACCESS_COOKIE_NAME, path="/", secure=settings.cookie_secure, samesite="lax")
    response.delete_cookie(
        REFRESH_COOKIE_NAME, path="/api/v1/auth", secure=settings.cookie_secure, samesite="lax"
    )
    response.delete_cookie(CSRF_COOKIE_NAME, path="/", secure=settings.cookie_secure, samesite="lax")


def _authenticate_api_key(raw_key: str) -> Principal:
    if not raw_key or "." not in raw_key:
        raise HTTPException(status_code=401, detail="Missing or invalid X-API-Key")
    candidate_hash = hash_secret(raw_key)
    with db() as conn:
        row = conn.execute(
            """
            SELECT id, tenant_id, name, key_hash, role, expires_at, revoked_at
            FROM api_keys
            WHERE key_hash = %s
            """,
            (candidate_hash,),
        ).fetchone()
        if not row or not hmac.compare_digest(row["key_hash"], candidate_hash):
            raise HTTPException(status_code=401, detail="Missing or invalid X-API-Key")
        if row["revoked_at"] is not None:
            raise HTTPException(status_code=401, detail="API key has been revoked")
        if row["expires_at"] is not None and row["expires_at"] <= datetime.now(UTC):
            raise HTTPException(status_code=401, detail="API key has expired")
        conn.execute(
            """
            UPDATE api_keys
            SET last_used_at = now()
            WHERE id = %s
              AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')
            """,
            (row["id"],),
        )
    return Principal(
        actor_type="api_key",
        actor_id=str(row["id"]),
        tenant_id=str(row["tenant_id"]),
        role=row["role"],
        label=f"key:{row['name']}",
        email=None,
    )


def verify_csrf_for_cookie_request(request: Request) -> None:
    if request.method not in UNSAFE_METHODS:
        return
    cookie_csrf = request.cookies.get(CSRF_COOKIE_NAME, "")
    header_csrf = request.headers.get("X-CSRF-Token", "")
    if not cookie_csrf or not header_csrf or not hmac.compare_digest(cookie_csrf, header_csrf):
        raise HTTPException(status_code=403, detail="CSRF verification failed")


def get_current_principal(request: Request) -> Principal:
    api_key_header = request.headers.get("X-API-Key")
    if api_key_header:
        principal = _authenticate_api_key(api_key_header.strip())
    else:
        access_cookie = request.cookies.get(ACCESS_COOKIE_NAME)
        if not access_cookie:
            raise HTTPException(status_code=401, detail="Authentication required")
        payload = decode_access_token(access_cookie)
        verify_csrf_for_cookie_request(request)
        user_id = str(payload.get("sub", ""))
        tenant_id = str(payload.get("tid", ""))
        try:
            UUID(user_id)
            UUID(tenant_id)
        except ValueError as exc:
            raise HTTPException(status_code=401, detail="Malformed session token") from exc
        with db() as conn:
            user = conn.execute(
                "SELECT id, tenant_id, email, role, is_active FROM users WHERE id = %s AND tenant_id = %s",
                (user_id, tenant_id),
            ).fetchone()
        if not user or not user["is_active"]:
            raise HTTPException(status_code=401, detail="User account inactive or not found")
        principal = Principal(
            actor_type="user",
            actor_id=str(user["id"]),
            tenant_id=str(user["tenant_id"]),
            role=user["role"],
            label=user["email"],
            email=user["email"],
        )

    tenant_id_var.set(principal.tenant_id)
    actor_var.set(principal.label)
    return principal


def require_roles(*allowed_roles: Role) -> Callable[[Principal], Principal]:
    def _checker(principal: Principal = Depends(get_current_principal)) -> Principal:
        if principal.role not in allowed_roles:
            raise HTTPException(
                status_code=403,
                detail=f"Role '{principal.role}' is not permitted for this action",
            )
        return principal

    return _checker


def validate_public_http_url(raw_url: str) -> str:
    parsed = urlparse(raw_url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("Source URL must use http:// or https:// with a valid hostname")
    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname:
        raise ValueError("Source URL is missing a hostname")
    if hostname in _FORBIDDEN_HOSTNAMES or hostname.endswith(_FORBIDDEN_SUFFIXES):
        raise ValueError("Source URL cannot target localhost or internal network hostnames")
    try:
        ip = ipaddress.ip_address(hostname)
    except ValueError:
        return raw_url.strip()
    if (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    ):
        raise ValueError("Source URL cannot target private, loopback, or reserved IP addresses")
    return raw_url.strip()


def _provider_fernet() -> Fernet:
    settings = get_settings()
    source_material = (
        settings.ai_credentials_encryption_key
        or f"{settings.jwt_secret_key}:{settings.api_key_pepper}"
    ).encode("utf-8")
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=b"creatoros-ai-provider-key-v1",
        info=b"fernet",
    )
    derived = base64.urlsafe_b64encode(hkdf.derive(source_material))
    return Fernet(derived)


def encrypt_provider_secret(plaintext: str) -> str:
    cleaned = plaintext.strip()
    if not cleaned:
        return ""
    return _provider_fernet().encrypt(cleaned.encode("utf-8")).decode("ascii")


def decrypt_provider_secret(ciphertext: str) -> str:
    if not ciphertext:
        return ""
    try:
        return _provider_fernet().decrypt(ciphertext.encode("ascii")).decode("utf-8")
    except InvalidToken as exc:
        raise HTTPException(
            status_code=500,
            detail="Stored AI credential could not be decrypted; check encryption key configuration",
        ) from exc


def mask_api_key(raw_key: str) -> str:
    cleaned = raw_key.strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 8:
        return "****"
    return f"{cleaned[:4]}…{cleaned[-4:]}"


def validate_provider_base_url(raw_url: str) -> str:
    cleaned = raw_url.strip().rstrip("/")
    if not cleaned:
        return ""
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("Provider Base URL must start with http:// or https://")
    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname or hostname == "metadata.google.internal":
        raise ValueError("Provider Base URL hostname is not permitted")
    try:
        ip = ipaddress.ip_address(hostname)
    except ValueError:
        return cleaned
    if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
        raise ValueError("Provider Base URL cannot target link-local metadata or multicast IPs")
    return cleaned
