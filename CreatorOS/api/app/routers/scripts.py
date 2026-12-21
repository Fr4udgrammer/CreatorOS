import json
from typing import Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, Request, Response

from app.config import get_settings
from app.db import db
from app.middleware import get_client_ip, limiter
from app.schemas.providers import JobTriggerRequest
from app.schemas.scripts import ChangeRequest, ScriptUpdateRequest
from app.security import Principal, get_current_principal, require_roles
from app.services.audit import record_audit
from app.services.jobs import enqueue_job
from app.services.openai_service import resolve_provider_config

router = APIRouter(prefix="/api/v1/scripts", tags=["scripts"])


@router.patch("/{script_id}")
def update_script(
    script_id: UUID,
    request: Request,
    body: ScriptUpdateRequest,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        current = conn.execute(
            "SELECT * FROM scripts WHERE id = %s AND tenant_id = %s",
            (str(script_id), principal.tenant_id),
        ).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail="Script not found")
        if current["status"] not in {"draft", "pending_review", "changes_requested"}:
            raise HTTPException(
                status_code=409,
                detail=f"Cannot edit script in status '{current['status']}'",
            )
        updated = conn.execute(
            """
            UPDATE scripts
            SET title = %s,
                hook = %s,
                narration = %s,
                estimated_duration_seconds = %s,
                updated_at = now()
            WHERE id = %s AND tenant_id = %s
            RETURNING *
            """,
            (
                body.title.strip() if body.title is not None else current["title"],
                body.hook.strip() if body.hook is not None else current["hook"],
                body.narration.strip() if body.narration is not None else current["narration"],
                (
                    body.estimated_duration_seconds
                    if body.estimated_duration_seconds is not None
                    else current["estimated_duration_seconds"]
                ),
                str(script_id),
                principal.tenant_id,
            ),
        ).fetchone()
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="script.edited",
            entity_type="script",
            entity_id=str(script_id),
            metadata={"fields": list(body.model_dump(exclude_none=True).keys())},
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"script": updated}


@router.post("/{script_id}/revise", status_code=202)
@limiter.limit(lambda: get_settings().rate_limit_ai)
def revise_script(
    script_id: UUID,
    request: Request,
    body: JobTriggerRequest | None = Body(default=None),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        req_provider_id = str(body.provider_config_id) if body and body.provider_config_id else None
        resolved = resolve_provider_config(conn, principal.tenant_id, req_provider_id)
        if not resolved:
            raise HTTPException(
                status_code=404 if req_provider_id else 503,
                detail=(
                    "Selected AI provider configuration not found"
                    if req_provider_id
                    else "No AI provider configured. Add an API key or Ollama endpoint in AI Providers."
                ),
            )
        previous = conn.execute(
            "SELECT id, status, topic_id, research_brief_id FROM scripts WHERE id = %s AND tenant_id = %s",
            (str(script_id), principal.tenant_id),
        ).fetchone()
        if not previous:
            raise HTTPException(status_code=404, detail="Script not found")
        if previous["status"] != "changes_requested":
            raise HTTPException(status_code=409, detail="Request changes before drafting a revision")
        if not previous["research_brief_id"]:
            raise HTTPException(status_code=409, detail="The script's research brief is unavailable")

        job, deduplicated = enqueue_job(
            conn,
            tenant_id=principal.tenant_id,
            created_by=principal.label,
            job_type="script_revise",
            entity_type="script",
            entity_id=str(script_id),
            payload={"script_id": str(script_id), "topic_id": str(previous["topic_id"])},
            idempotency_key=idempotency_key,
            provider_config_id=resolved.config_id,
            provider_name=resolved.provider,
        )
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="job.enqueued.script_revise",
            entity_type="job",
            entity_id=str(job["id"]),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"job": job, "deduplicated": deduplicated, "revision_of": str(script_id)}


@router.post("/{script_id}/approve")
def approve_script(
    script_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin", "editor", "reviewer")),
) -> dict[str, Any]:
    reviewer_id = principal.actor_id if principal.actor_type == "user" else None
    with db() as conn:
        updated = conn.execute(
            """
            UPDATE scripts
            SET status = 'approved',
                approved_by = %s,
                approved_at = now(),
                updated_at = now()
            WHERE id = %s AND tenant_id = %s AND status = 'pending_review'
            RETURNING *
            """,
            (principal.label, str(script_id), principal.tenant_id),
        ).fetchone()
        if not updated:
            current = conn.execute(
                "SELECT status FROM scripts WHERE id = %s AND tenant_id = %s",
                (str(script_id), principal.tenant_id),
            ).fetchone()
            if not current:
                raise HTTPException(status_code=404, detail="Script not found")
            raise HTTPException(
                status_code=409,
                detail=f"Cannot approve script in status {current['status']}",
            )

        conn.execute(
            """
            INSERT INTO approval_events (
              id, tenant_id, entity_type, entity_id, decision, reviewer_id, reviewer
            )
            VALUES (%s, %s, 'script', %s, 'approved', %s, %s)
            """,
            (str(uuid4()), principal.tenant_id, str(script_id), reviewer_id, principal.label),
        )
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="script.approved",
            entity_type="script",
            entity_id=str(script_id),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {
        "script": updated,
        "message": "Script approved for production handoff only; this does not publish anything.",
    }


@router.post("/{script_id}/request-changes")
def request_changes(
    script_id: UUID,
    request: Request,
    body: ChangeRequest,
    principal: Principal = Depends(require_roles("admin", "editor", "reviewer")),
) -> dict[str, Any]:
    reviewer_id = principal.actor_id if principal.actor_type == "user" else None
    with db() as conn:
        row = conn.execute(
            """
            UPDATE scripts
            SET status = 'changes_requested',
                updated_at = now()
            WHERE id = %s AND tenant_id = %s AND status = 'pending_review'
            RETURNING *
            """,
            (str(script_id), principal.tenant_id),
        ).fetchone()
        if not row:
            current = conn.execute(
                "SELECT status FROM scripts WHERE id = %s AND tenant_id = %s",
                (str(script_id), principal.tenant_id),
            ).fetchone()
            if not current:
                raise HTTPException(status_code=404, detail="Script not found")
            raise HTTPException(
                status_code=409,
                detail=f"Cannot request changes for script in status {current['status']}",
            )
        conn.execute(
            """
            INSERT INTO approval_events (
              id, tenant_id, entity_type, entity_id, decision, reviewer_id, reviewer, notes
            )
            VALUES (%s, %s, 'script', %s, 'changes_requested', %s, %s, %s)
            """,
            (
                str(uuid4()),
                principal.tenant_id,
                str(script_id),
                reviewer_id,
                principal.label,
                body.notes.strip(),
            ),
        )
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="script.changes_requested",
            entity_type="script",
            entity_id=str(script_id),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"script": row}


@router.get("/{script_id}/export")
def export_script(
    script_id: UUID,
    format: Literal["md", "json"] = Query(default="md"),
    principal: Principal = Depends(get_current_principal),
) -> Response:
    with db() as conn:
        script = conn.execute(
            "SELECT * FROM scripts WHERE id = %s AND tenant_id = %s",
            (str(script_id), principal.tenant_id),
        ).fetchone()
        if not script:
            raise HTTPException(status_code=404, detail="Script not found")
        brief = (
            conn.execute(
                "SELECT summary, citations FROM research_briefs WHERE id = %s AND tenant_id = %s",
                (str(script["research_brief_id"]), principal.tenant_id),
            ).fetchone()
            if script["research_brief_id"]
            else None
        )

    if format == "json":
        payload = json.dumps({"script": script, "research_brief": brief}, indent=2, default=str)
        return Response(
            content=payload,
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="script-{script_id}.json"'},
        )

    lines = [
        f"# {script['title']}",
        "",
        f"- **Version**: {script['version_number']}",
        f"- **Status**: {script['status']}",
        f"- **Estimated Duration**: {script.get('estimated_duration_seconds') or 'N/A'}s",
        "",
        "## Hook",
        "",
        script["hook"],
        "",
        "## Outline",
        "",
    ]
    for idx, section in enumerate(script.get("outline") or [], start=1):
        lines.append(f"{idx}. **{section.get('heading', '')}** — {section.get('purpose', '')}")
    lines.extend(["", "## Narration", "", script["narration"], ""])
    if script.get("visual_directions"):
        lines.extend(["## Visual Directions", ""])
        for vd in script["visual_directions"]:
            lines.append(f"- **{vd.get('section', '')}**: {vd.get('visual', '')}")
        lines.append("")
    if brief and brief.get("citations"):
        lines.extend(["## Research Citations", ""])
        for cite in brief["citations"]:
            lines.append(f"- [{cite.get('title', 'Source')}]({cite.get('url', '')})")
        lines.append("")

    return Response(
        content="\n".join(lines),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="script-{script_id}.md"'},
    )
