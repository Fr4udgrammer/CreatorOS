from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request

from app.config import get_settings
from app.db import db
from app.middleware import get_client_ip
from app.schemas.providers import (
    PROVIDER_CATALOG,
    ProviderCreateRequest,
    ProviderModelListRequest,
    ProviderUpdateRequest,
)
from app.security import (
    Principal,
    decrypt_provider_secret,
    encrypt_provider_secret,
    get_current_principal,
    mask_api_key,
    require_roles,
)
from app.services.audit import record_audit
from app.services.openai_service import (
    PermanentAIError,
    ResolvedProvider,
    TransientAIError,
    discover_provider_models,
    test_provider_connection,
)

router = APIRouter(prefix="/api/v1/ai-providers", tags=["ai-providers"])


def _public_provider(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "provider": row["provider"],
        "display_name": row["display_name"],
        "model_name": row["model_name"],
        "base_url": row["base_url"],
        "key_hint": row["key_hint"],
        "has_api_key": bool(row["encrypted_api_key"]),
        "is_default": row["is_default"],
        "is_active": row["is_active"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@router.get("")
def list_ai_providers(principal: Principal = Depends(get_current_principal)) -> dict[str, Any]:
    settings = get_settings()
    with db() as conn:
        rows = conn.execute(
            """
            SELECT * FROM ai_provider_configs
            WHERE tenant_id = %s
            ORDER BY is_default DESC, created_at DESC
            """,
            (principal.tenant_id,),
        ).fetchall()
    return {
        "providers": [_public_provider(row) for row in rows],
        "env_fallback_configured": bool(settings.openai_api_key),
        "env_fallback_model": settings.openai_model if settings.openai_api_key else None,
        "catalog": PROVIDER_CATALOG,
    }


@router.post("", status_code=201)
def create_ai_provider(
    request: Request,
    body: ProviderCreateRequest,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    meta = PROVIDER_CATALOG[body.provider]
    raw_key = body.api_key.strip()
    if meta["requires_api_key"] and not raw_key:
        raise HTTPException(
            status_code=422,
            detail=f"{meta['label']} requires an API key",
        )

    base_url = body.base_url or str(meta["default_base_url"])
    if body.provider == "openai_compatible" and not base_url:
        raise HTTPException(status_code=422, detail="OpenAI-compatible providers require a Base URL")

    provider_id = str(uuid4())
    encrypted = encrypt_provider_secret(raw_key)
    hint = mask_api_key(raw_key) if raw_key else "Local / no key"
    created_by = principal.actor_id if principal.actor_type == "user" else None

    with db() as conn:
        if body.is_default:
            conn.execute(
                """
                UPDATE ai_provider_configs
                SET is_default = false
                WHERE tenant_id = %s AND is_default = true
                """,
                (principal.tenant_id,),
            )
        row = conn.execute(
            """
            INSERT INTO ai_provider_configs (
              id, tenant_id, created_by_user_id, provider, display_name,
              model_name, base_url, encrypted_api_key, key_hint, is_default, is_active
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, true)
            RETURNING *
            """,
            (
                provider_id,
                principal.tenant_id,
                created_by,
                body.provider,
                body.display_name.strip(),
                body.model_name.strip(),
                base_url,
                encrypted,
                hint,
                body.is_default,
            ),
        ).fetchone()
        assert row is not None
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="ai_provider.created",
            entity_type="ai_provider_config",
            entity_id=provider_id,
            metadata={"provider": body.provider, "model_name": body.model_name.strip()},
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"provider": _public_provider(row)}


@router.post("/models")
def list_provider_models_endpoint(
    body: ProviderModelListRequest,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    meta = PROVIDER_CATALOG[body.provider]
    raw_key = body.api_key.strip()
    base_url = body.base_url or str(meta["default_base_url"])

    if body.provider_id is not None and (not raw_key or not body.base_url):
        with db() as conn:
            row = conn.execute(
                "SELECT * FROM ai_provider_configs WHERE id = %s AND tenant_id = %s",
                (str(body.provider_id), principal.tenant_id),
            ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="AI provider configuration not found")
        if not raw_key:
            raw_key = decrypt_provider_secret(row["encrypted_api_key"] or "")
        if not body.base_url:
            base_url = row["base_url"] or str(meta["default_base_url"])

    if meta["requires_api_key"] and not raw_key:
        raise HTTPException(
            status_code=422,
            detail=f"Enter your {meta['label']} API key first to load live models",
        )
    if body.provider == "openai_compatible" and not base_url:
        raise HTTPException(status_code=422, detail="Enter a Base URL first to load models")

    try:
        models = discover_provider_models(
            provider=body.provider,
            base_url=base_url,
            api_key=raw_key,
        )
    except PermanentAIError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except TransientAIError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return {"models": models, "suggested_models": meta["suggested_models"]}


@router.patch("/{provider_id}")
def update_ai_provider(
    provider_id: UUID,
    request: Request,
    body: ProviderUpdateRequest,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        current = conn.execute(
            "SELECT * FROM ai_provider_configs WHERE id = %s AND tenant_id = %s",
            (str(provider_id), principal.tenant_id),
        ).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail="AI provider configuration not found")

        next_is_active = body.is_active if body.is_active is not None else current["is_active"]
        next_is_default = body.is_default if body.is_default is not None else current["is_default"]
        if not next_is_active:
            next_is_default = False

        if next_is_default:
            conn.execute(
                """
                UPDATE ai_provider_configs
                SET is_default = false
                WHERE tenant_id = %s AND id <> %s AND is_default = true
                """,
                (principal.tenant_id, str(provider_id)),
            )

        encrypted = current["encrypted_api_key"]
        hint = current["key_hint"]
        if body.api_key is not None and body.api_key.strip():
            raw_key = body.api_key.strip()
            encrypted = encrypt_provider_secret(raw_key)
            hint = mask_api_key(raw_key)

        updated = conn.execute(
            """
            UPDATE ai_provider_configs
            SET display_name = %s,
                model_name = %s,
                base_url = %s,
                encrypted_api_key = %s,
                key_hint = %s,
                is_default = %s,
                is_active = %s,
                updated_at = now()
            WHERE id = %s AND tenant_id = %s
            RETURNING *
            """,
            (
                body.display_name.strip() if body.display_name is not None else current["display_name"],
                body.model_name.strip() if body.model_name is not None else current["model_name"],
                body.base_url if body.base_url is not None else current["base_url"],
                encrypted,
                hint,
                next_is_default,
                next_is_active,
                str(provider_id),
                principal.tenant_id,
            ),
        ).fetchone()
        assert updated is not None
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="ai_provider.updated",
            entity_type="ai_provider_config",
            entity_id=str(provider_id),
            metadata={"provider": current["provider"], "is_default": next_is_default},
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"provider": _public_provider(updated)}


@router.delete("/{provider_id}")
def delete_ai_provider(
    provider_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        deleted = conn.execute(
            """
            DELETE FROM ai_provider_configs
            WHERE id = %s AND tenant_id = %s
            RETURNING id, provider, display_name
            """,
            (str(provider_id), principal.tenant_id),
        ).fetchone()
        if not deleted:
            raise HTTPException(status_code=404, detail="AI provider configuration not found")
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="ai_provider.deleted",
            entity_type="ai_provider_config",
            entity_id=str(provider_id),
            metadata={"provider": deleted["provider"], "display_name": deleted["display_name"]},
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"deleted": True, "id": str(provider_id)}


@router.post("/{provider_id}/test")
def test_ai_provider(
    provider_id: UUID,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM ai_provider_configs WHERE id = %s AND tenant_id = %s",
            (str(provider_id), principal.tenant_id),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="AI provider configuration not found")

    resolved = ResolvedProvider(
        config_id=str(row["id"]),
        provider=row["provider"],
        display_name=row["display_name"],
        model_name=row["model_name"],
        base_url=row["base_url"] or "",
        api_key=decrypt_provider_secret(row["encrypted_api_key"] or ""),
    )
    try:
        result = test_provider_connection(resolved)
    except (PermanentAIError, TransientAIError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"result": result}
