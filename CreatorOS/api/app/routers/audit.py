from typing import Any

from fastapi import APIRouter, Depends, Query

from app.db import db
from app.security import Principal, get_current_principal

router = APIRouter(prefix="/api/v1", tags=["audit"])


@router.get("/audit-logs")
def list_audit_logs(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_current_principal),
) -> dict[str, Any]:
    with db() as conn:
        rows = conn.execute(
            """
            SELECT id, actor_type, actor_label, action, entity_type, entity_id,
                   metadata, ip_address, request_id, created_at
            FROM audit_logs
            WHERE tenant_id = %s
            ORDER BY created_at DESC
            LIMIT %s OFFSET %s
            """,
            (principal.tenant_id, limit, offset),
        ).fetchall()
    return {"audit_logs": rows}


@router.get("/agent-runs")
def list_agent_runs(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_current_principal),
) -> dict[str, Any]:
    with db() as conn:
        rows = conn.execute(
            """
            SELECT id, job_id, provider_name, agent_name, entity_type, entity_id, status, model_name,
                   prompt_tokens, completion_tokens, total_tokens, duration_ms,
                   error_message, started_at, finished_at
            FROM agent_runs
            WHERE tenant_id = %s
            ORDER BY started_at DESC
            LIMIT %s OFFSET %s
            """,
            (principal.tenant_id, limit, offset),
        ).fetchall()
    return {"agent_runs": rows}
