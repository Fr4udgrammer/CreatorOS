from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from app.db import db
from app.middleware import get_client_ip
from app.security import Principal, get_current_principal, require_roles
from app.services.audit import record_audit
from app.services.jobs import cancel_job

router = APIRouter(prefix="/api/v1/jobs", tags=["jobs"])


@router.get("")
def list_jobs(
    status: Literal["all", "queued", "running", "succeeded", "failed", "cancelled"] = Query(default="all"),
    limit: int = Query(default=30, ge=1, le=100),
    principal: Principal = Depends(get_current_principal),
) -> dict[str, Any]:
    with db() as conn:
        if status == "all":
            rows = conn.execute(
                """
                SELECT * FROM jobs
                WHERE tenant_id = %s
                ORDER BY created_at DESC LIMIT %s
                """,
                (principal.tenant_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM jobs
                WHERE tenant_id = %s AND status = %s
                ORDER BY created_at DESC LIMIT %s
                """,
                (principal.tenant_id, status, limit),
            ).fetchall()
    return {"jobs": rows}


@router.get("/{job_id}")
def get_job(
    job_id: UUID,
    principal: Principal = Depends(get_current_principal),
) -> dict[str, Any]:
    with db() as conn:
        job = conn.execute(
            "SELECT * FROM jobs WHERE id = %s AND tenant_id = %s",
            (str(job_id), principal.tenant_id),
        ).fetchone()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return {"job": job}


@router.post("/{job_id}/cancel")
def cancel_job_endpoint(
    job_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        job = cancel_job(conn, tenant_id=principal.tenant_id, job_id=str(job_id))
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="job.cancel_requested",
            entity_type="job",
            entity_id=str(job_id),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"job": job}
