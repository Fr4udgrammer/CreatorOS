from __future__ import annotations

from pathlib import Path

from alembic import command
from alembic.config import Config
from app.db import close_pool, db, init_pool


def test_alembic_roundtrip() -> None:
    alembic_ini = Path(__file__).resolve().parents[1] / "alembic.ini"
    cfg = Config(str(alembic_ini))

    close_pool()
    try:
        command.downgrade(cfg, "base")
        command.upgrade(cfg, "head")
    finally:
        init_pool()

    with db() as conn:
        tables = {
            row["table_name"]
            for row in conn.execute(
                """
                SELECT table_name
                FROM information_schema.tables
                WHERE table_schema = 'public'
                """
            ).fetchall()
        }
    expected = {
        "tenants",
        "users",
        "user_sessions",
        "api_keys",
        "channels",
        "topics",
        "research_briefs",
        "scripts",
        "video_projects",
        "assets",
        "approval_events",
        "jobs",
        "agent_runs",
        "audit_logs",
    }
    assert expected.issubset(tables)
