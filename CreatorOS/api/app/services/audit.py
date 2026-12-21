from __future__ import annotations

from typing import Any

from psycopg import Connection

from app.db import jsonb


def record_audit(
    conn: Connection[dict[str, Any]],
    *,
    tenant_id: str,
    actor_type: str,
    actor_id: str | None,
    actor_label: str,
    action: str,
    entity_type: str | None = None,
    entity_id: str | None = None,
    metadata: dict[str, Any] | None = None,
    ip_address: str | None = None,
    request_id: str | None = None,
) -> None:
    conn.execute(
        """
        INSERT INTO audit_logs (
          tenant_id, actor_type, actor_id, actor_label, action,
          entity_type, entity_id, metadata, ip_address, request_id
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            tenant_id,
            actor_type,
            actor_id,
            actor_label,
            action,
            entity_type,
            entity_id,
            jsonb(metadata or {}),
            ip_address,
            request_id,
        ),
    )
