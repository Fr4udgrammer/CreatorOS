from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, Request

from app.config import get_settings
from app.db import db
from app.middleware import get_client_ip, limiter
from app.schemas.providers import JobTriggerRequest
from app.schemas.research import ResearchVerifyRequest
from app.schemas.topics import TopicRequest
from app.security import Principal, get_current_principal, require_roles
from app.services.audit import record_audit
from app.services.jobs import enqueue_job
from app.services.openai_service import ResolvedProvider, resolve_provider_config

router = APIRouter(prefix="/api/v1", tags=["topics"])


def _require_provider(
    conn: Any,
    tenant_id: str,
    provider_config_id: UUID | None,
) -> ResolvedProvider:
    requested_id = str(provider_config_id) if provider_config_id else None
    resolved = resolve_provider_config(conn, tenant_id, requested_id)
    if not resolved:
        if requested_id:
            raise HTTPException(status_code=404, detail="Selected AI provider configuration not found")
        raise HTTPException(
            status_code=503,
            detail="No AI provider configured. Add an API key or Ollama endpoint in AI Providers.",
        )
    return resolved


@router.get("/topics")
def list_topics(
    channel_id: UUID = Query(...),
    limit: int = Query(default=100, ge=1, le=250),
    offset: int = Query(default=0, ge=0),
    view: Literal["active", "archived", "all"] = Query(default="active"),
    stage: Literal["all", "idea", "researching", "researched", "scripted"] = Query(default="all"),
    q: str = Query(default="", max_length=200),
    sort: Literal["newest", "score_desc"] = Query(default="newest"),
    principal: Principal = Depends(get_current_principal),
) -> dict[str, Any]:
    cleaned_q = q.strip()
    like_q = f"%{cleaned_q}%"
    filter_params = (
        principal.tenant_id,
        str(channel_id),
        view,
        view,
        view,
        stage,
        view,
        stage,
        cleaned_q,
        like_q,
        like_q,
    )

    with db() as conn:
        count_row = conn.execute(
            """
            SELECT COUNT(*) AS total
            FROM topics
            WHERE tenant_id = %s
              AND channel_id = %s
              AND (
                (%s = 'active' AND status <> 'archived')
                OR (%s = 'archived' AND status = 'archived')
                OR (%s = 'all')
              )
              AND (%s = 'all' OR %s = 'archived' OR status = %s)
              AND (%s = '' OR title ILIKE %s OR angle ILIKE %s)
            """,
            filter_params,
        ).fetchone()
        rows = conn.execute(
            """
            SELECT *
            FROM topics
            WHERE tenant_id = %s
              AND channel_id = %s
              AND (
                (%s = 'active' AND status <> 'archived')
                OR (%s = 'archived' AND status = 'archived')
                OR (%s = 'all')
              )
              AND (%s = 'all' OR %s = 'archived' OR status = %s)
              AND (%s = '' OR title ILIKE %s OR angle ILIKE %s)
            ORDER BY
              CASE WHEN %s = 'score_desc' THEN COALESCE(priority_score, 0) ELSE 0 END DESC,
              created_at DESC
            LIMIT %s OFFSET %s
            """,
            (*filter_params, sort, limit, offset),
        ).fetchall()
    return {"topics": rows, "total": int(count_row["total"]) if count_row else 0}


@router.get("/topics/{topic_id}")
def get_topic(
    topic_id: UUID,
    principal: Principal = Depends(get_current_principal),
) -> dict[str, Any]:
    with db() as conn:
        topic = conn.execute(
            "SELECT * FROM topics WHERE id = %s AND tenant_id = %s",
            (str(topic_id), principal.tenant_id),
        ).fetchone()
        if not topic:
            raise HTTPException(status_code=404, detail="Topic not found")
        brief = conn.execute(
            """
            SELECT * FROM research_briefs
            WHERE topic_id = %s AND tenant_id = %s
            ORDER BY created_at DESC LIMIT 1
            """,
            (str(topic_id), principal.tenant_id),
        ).fetchone()
        scripts = conn.execute(
            """
            SELECT s.*,
              (SELECT e.notes FROM approval_events e
               WHERE e.entity_type = 'script' AND e.entity_id = s.id AND e.tenant_id = s.tenant_id
                 AND e.decision = 'changes_requested'
               ORDER BY e.created_at DESC LIMIT 1) AS revision_notes
            FROM scripts s
            WHERE s.topic_id = %s AND s.tenant_id = %s
            ORDER BY s.created_at DESC
            """,
            (str(topic_id), principal.tenant_id),
        ).fetchall()
        projects = conn.execute(
            "SELECT * FROM video_projects WHERE topic_id = %s AND tenant_id = %s ORDER BY created_at DESC",
            (str(topic_id), principal.tenant_id),
        ).fetchall()
        for project in projects:
            project["assets"] = conn.execute(
                """
                SELECT * FROM assets
                WHERE project_id = %s AND tenant_id = %s
                ORDER BY scene_number, created_at
                """,
                (project["id"], principal.tenant_id),
            ).fetchall()
        jobs = conn.execute(
            """
            SELECT * FROM jobs
            WHERE tenant_id = %s AND entity_id = %s
            ORDER BY created_at DESC LIMIT 10
            """,
            (principal.tenant_id, str(topic_id)),
        ).fetchall()
    return {
        "topic": topic,
        "research_brief": brief,
        "scripts": scripts,
        "production_projects": projects,
        "jobs": jobs,
    }


@router.post("/topics/generate", status_code=202)
@limiter.limit(lambda: get_settings().rate_limit_ai)
def generate_topics(
    request: Request,
    body: TopicRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        resolved = _require_provider(conn, principal.tenant_id, body.provider_config_id)
        channel = conn.execute(
            "SELECT id FROM channels WHERE id = %s AND tenant_id = %s",
            (str(body.channel_id), principal.tenant_id),
        ).fetchone()
        if not channel:
            raise HTTPException(status_code=404, detail="Channel not found")
        job, deduplicated = enqueue_job(
            conn,
            tenant_id=principal.tenant_id,
            created_by=principal.label,
            job_type="topic_generate",
            entity_type="channel",
            entity_id=str(body.channel_id),
            payload={
                "channel_id": str(body.channel_id),
                "niche": body.niche.strip(),
                "audience": body.audience.strip(),
                "count": body.count,
            },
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
            action="job.enqueued.topic_generate",
            entity_type="job",
            entity_id=str(job["id"]),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"job": job, "deduplicated": deduplicated}


@router.post("/topics/{topic_id}/research", status_code=202)
@limiter.limit(lambda: get_settings().rate_limit_ai)
def research_topic(
    topic_id: UUID,
    request: Request,
    body: JobTriggerRequest | None = Body(default=None),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        resolved = _require_provider(conn, principal.tenant_id, body.provider_config_id if body else None)
        topic = conn.execute(
            "SELECT id, status FROM topics WHERE id = %s AND tenant_id = %s",
            (str(topic_id), principal.tenant_id),
        ).fetchone()
        if not topic:
            raise HTTPException(status_code=404, detail="Topic not found")
        if topic["status"] == "archived":
            raise HTTPException(status_code=409, detail="Restore archived topic before researching")
        job, deduplicated = enqueue_job(
            conn,
            tenant_id=principal.tenant_id,
            created_by=principal.label,
            job_type="topic_research",
            entity_type="topic",
            entity_id=str(topic_id),
            payload={"topic_id": str(topic_id)},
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
            action="job.enqueued.topic_research",
            entity_type="job",
            entity_id=str(job["id"]),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"job": job, "deduplicated": deduplicated}


@router.patch("/research-briefs/{brief_id}/verify")
def verify_research_brief(
    brief_id: UUID,
    request: Request,
    body: ResearchVerifyRequest,
    principal: Principal = Depends(require_roles("admin", "editor", "reviewer")),
) -> dict[str, Any]:
    with db() as conn:
        updated = conn.execute(
            """
            UPDATE research_briefs
            SET fact_check_status = %s,
                verified_by = CASE WHEN %s = 'needs_human_verification' THEN NULL ELSE %s END,
                verified_at = CASE WHEN %s = 'needs_human_verification' THEN NULL ELSE now() END
            WHERE id = %s AND tenant_id = %s
            RETURNING *
            """,
            (
                body.fact_check_status,
                body.fact_check_status,
                principal.label,
                body.fact_check_status,
                str(brief_id),
                principal.tenant_id,
            ),
        ).fetchone()
        if not updated:
            raise HTTPException(status_code=404, detail="Research brief not found")
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="research.fact_check_updated",
            entity_type="research_brief",
            entity_id=str(brief_id),
            metadata={"fact_check_status": body.fact_check_status},
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"research_brief": updated}


@router.post("/topics/{topic_id}/script", status_code=202)
@limiter.limit(lambda: get_settings().rate_limit_ai)
def create_script(
    topic_id: UUID,
    request: Request,
    body: JobTriggerRequest | None = Body(default=None),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        resolved = _require_provider(conn, principal.tenant_id, body.provider_config_id if body else None)
        topic = conn.execute(
            "SELECT id, status FROM topics WHERE id = %s AND tenant_id = %s",
            (str(topic_id), principal.tenant_id),
        ).fetchone()
        if not topic:
            raise HTTPException(status_code=404, detail="Topic not found")
        if topic["status"] == "archived":
            raise HTTPException(status_code=409, detail="Restore archived topic before drafting script")
        brief = conn.execute(
            """
            SELECT id FROM research_briefs
            WHERE topic_id = %s AND tenant_id = %s
            ORDER BY created_at DESC LIMIT 1
            """,
            (str(topic_id), principal.tenant_id),
        ).fetchone()
        if not brief:
            raise HTTPException(status_code=409, detail="Generate a research brief first")
        job, deduplicated = enqueue_job(
            conn,
            tenant_id=principal.tenant_id,
            created_by=principal.label,
            job_type="script_create",
            entity_type="topic",
            entity_id=str(topic_id),
            payload={"topic_id": str(topic_id), "research_brief_id": str(brief["id"])},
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
            action="job.enqueued.script_create",
            entity_type="job",
            entity_id=str(job["id"]),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"job": job, "deduplicated": deduplicated, "approval_required": True}


@router.post("/topics/{topic_id}/archive")
def archive_topic(
    topic_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        topic = conn.execute(
            """
            UPDATE topics
            SET status_before_archive = status,
                status = 'archived',
                archived_at = now(),
                updated_at = now()
            WHERE id = %s AND tenant_id = %s AND status <> 'archived'
            RETURNING *
            """,
            (str(topic_id), principal.tenant_id),
        ).fetchone()
        if not topic:
            topic = conn.execute(
                "SELECT * FROM topics WHERE id = %s AND tenant_id = %s",
                (str(topic_id), principal.tenant_id),
            ).fetchone()
            if not topic:
                raise HTTPException(status_code=404, detail="Topic not found")
        else:
            record_audit(
                conn,
                tenant_id=principal.tenant_id,
                actor_type=principal.actor_type,
                actor_id=principal.actor_id,
                actor_label=principal.label,
                action="topic.archived",
                entity_type="topic",
                entity_id=str(topic_id),
                ip_address=get_client_ip(request),
                request_id=request.headers.get("x-request-id"),
            )
    return {"topic": topic}


@router.post("/topics/{topic_id}/restore")
def restore_topic(
    topic_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        topic = conn.execute(
            """
            UPDATE topics
            SET status = COALESCE(status_before_archive, 'idea'),
                status_before_archive = NULL,
                archived_at = NULL,
                updated_at = now()
            WHERE id = %s AND tenant_id = %s AND status = 'archived'
            RETURNING *
            """,
            (str(topic_id), principal.tenant_id),
        ).fetchone()
        if not topic:
            topic = conn.execute(
                "SELECT * FROM topics WHERE id = %s AND tenant_id = %s",
                (str(topic_id), principal.tenant_id),
            ).fetchone()
            if not topic:
                raise HTTPException(status_code=404, detail="Topic not found")
        else:
            record_audit(
                conn,
                tenant_id=principal.tenant_id,
                actor_type=principal.actor_type,
                actor_id=principal.actor_id,
                actor_label=principal.label,
                action="topic.restored",
                entity_type="topic",
                entity_id=str(topic_id),
                ip_address=get_client_ip(request),
                request_id=request.headers.get("x-request-id"),
            )
    return {"topic": topic}
