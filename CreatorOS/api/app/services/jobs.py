from __future__ import annotations

from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from psycopg import Connection

from app.db import jsonb


def enqueue_job(
    conn: Connection[dict[str, Any]],
    *,
    tenant_id: str,
    created_by: str,
    job_type: str,
    entity_type: str,
    entity_id: str,
    payload: dict[str, Any],
    idempotency_key: str | None = None,
    provider_config_id: str | None = None,
    provider_name: str | None = None,
) -> tuple[dict[str, Any], bool]:
    cleaned_key = idempotency_key.strip()[:128] if idempotency_key else None
    if cleaned_key:
        existing = conn.execute(
            """
            SELECT * FROM jobs
            WHERE tenant_id = %s AND idempotency_key = %s
            """,
            (tenant_id, cleaned_key),
        ).fetchone()
        if existing:
            return existing, True

    job = conn.execute(
        """
        INSERT INTO jobs (
          id, tenant_id, created_by, job_type, entity_type, entity_id,
          provider_config_id, provider_name, idempotency_key, payload
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING *
        """,
        (
            str(uuid4()),
            tenant_id,
            created_by,
            job_type,
            entity_type,
            entity_id,
            provider_config_id,
            provider_name,
            cleaned_key,
            jsonb(payload),
        ),
    ).fetchone()
    assert job is not None
    return job, False


def cancel_job(
    conn: Connection[dict[str, Any]],
    *,
    tenant_id: str,
    job_id: str,
) -> dict[str, Any]:
    job = conn.execute(
        "SELECT * FROM jobs WHERE id = %s AND tenant_id = %s FOR UPDATE",
        (job_id, tenant_id),
    ).fetchone()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    if job["status"] == "queued":
        updated = conn.execute(
            """
            UPDATE jobs
            SET status = 'cancelled',
                cancel_requested = true,
                error_message = 'Cancelled before execution',
                finished_at = now()
            WHERE id = %s AND tenant_id = %s
            RETURNING *
            """,
            (job_id, tenant_id),
        ).fetchone()
        assert updated is not None
        return updated

    if job["status"] == "running":
        updated = conn.execute(
            """
            UPDATE jobs
            SET cancel_requested = true
            WHERE id = %s AND tenant_id = %s
            RETURNING *
            """,
            (job_id, tenant_id),
        ).fetchone()
        assert updated is not None
        return updated

    return job
