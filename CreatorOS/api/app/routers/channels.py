from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request

from app.db import db
from app.middleware import get_client_ip
from app.schemas.channels import ChannelCreateRequest, ChannelUpdateRequest
from app.security import Principal, get_current_principal, require_roles
from app.services.audit import record_audit

router = APIRouter(prefix="/api/v1/channels", tags=["channels"])


@router.get("")
def list_channels(principal: Principal = Depends(get_current_principal)) -> dict[str, Any]:
    with db() as conn:
        rows = conn.execute(
            """
            SELECT id, name, language, niche, audience, style_guide, created_at, updated_at
            FROM channels
            WHERE tenant_id = %s
            ORDER BY created_at, name
            """,
            (principal.tenant_id,),
        ).fetchall()
    return {"channels": rows}


@router.post("", status_code=201)
def create_channel(
    request: Request,
    body: ChannelCreateRequest,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    channel_id = str(uuid4())
    with db() as conn:
        channel = conn.execute(
            """
            INSERT INTO channels (id, tenant_id, name, language, niche, audience, style_guide)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            RETURNING id, name, language, niche, audience, style_guide, created_at, updated_at
            """,
            (
                channel_id,
                principal.tenant_id,
                body.name.strip(),
                body.language.strip(),
                body.niche.strip(),
                body.audience.strip(),
                body.style_guide.strip(),
            ),
        ).fetchone()
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="channel.created",
            entity_type="channel",
            entity_id=channel_id,
            metadata={"name": body.name.strip()},
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"channel": channel}


@router.patch("/{channel_id}")
def update_channel(
    channel_id: UUID,
    request: Request,
    body: ChannelUpdateRequest,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        current = conn.execute(
            "SELECT * FROM channels WHERE id = %s AND tenant_id = %s",
            (str(channel_id), principal.tenant_id),
        ).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail="Channel not found")
        updated = conn.execute(
            """
            UPDATE channels
            SET name = %s,
                language = %s,
                niche = %s,
                audience = %s,
                style_guide = %s,
                updated_at = now()
            WHERE id = %s AND tenant_id = %s
            RETURNING id, name, language, niche, audience, style_guide, created_at, updated_at
            """,
            (
                body.name.strip() if body.name is not None else current["name"],
                body.language.strip() if body.language is not None else current["language"],
                body.niche.strip() if body.niche is not None else current["niche"],
                body.audience.strip() if body.audience is not None else (current["audience"] or ""),
                body.style_guide.strip() if body.style_guide is not None else current["style_guide"],
                str(channel_id),
                principal.tenant_id,
            ),
        ).fetchone()
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="channel.updated",
            entity_type="channel",
            entity_id=str(channel_id),
            metadata=body.model_dump(exclude_none=True),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"channel": updated}
