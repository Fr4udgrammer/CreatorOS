"""One-time migration utility: copy legacy SQLite data into PostgreSQL.

Usage (inside API container or environment with DATABASE_URL set):
  python scripts/migrate_sqlite_to_postgres.py --sqlite-path /legacy/creatoros.sqlite3
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
from datetime import datetime, timezone

import psycopg
from psycopg.types.json import Jsonb


def _parse_json(val: object, default: object) -> object:
    if val is None:
        return default
    if isinstance(val, (dict, list)):
        return val
    if isinstance(val, str):
        try:
            return json.loads(val)
        except json.JSONDecodeError:
            return default
    return default


def main() -> int:
    parser = argparse.ArgumentParser(description="Migrate legacy CreatorOS SQLite rows to PostgreSQL")
    parser.add_argument("--sqlite-path", required=True, help="Path to creatoros.sqlite3")
    parser.add_argument("--database-url", default=os.environ.get("DATABASE_URL", ""))
    args = parser.parse_args()

    if not args.database_url:
        raise RuntimeError("DATABASE_URL is required")

    sq = sqlite3.connect(args.sqlite_path)
    sq.row_factory = sqlite3.Row

    with psycopg.connect(args.database_url) as pg:
        with pg.cursor() as cur:
            # Ensure tenants exist for all channels
            channels = sq.execute("SELECT * FROM channels").fetchall()
            for ch in channels:
                cur.execute(
                    """
                    INSERT INTO tenants (id, name, slug)
                    VALUES (%s, 'Migrated Workspace', %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (ch["tenant_id"], f"tenant-{ch['tenant_id'][:8]}"),
                )
                cur.execute(
                    """
                    INSERT INTO channels (id, tenant_id, name, language, niche, audience, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        ch["id"],
                        ch["tenant_id"],
                        ch["name"],
                        ch["language"],
                        ch["niche"],
                        ch["audience"],
                        ch["created_at"],
                    ),
                )

            for t in sq.execute("SELECT * FROM topics").fetchall():
                cur.execute(
                    """
                    INSERT INTO topics (
                      id, tenant_id, channel_id, title, angle, audience_promise, rationale,
                      priority_score, status, status_before_archive, created_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        t["id"],
                        t["tenant_id"],
                        t["channel_id"],
                        t["title"],
                        t["angle"],
                        t["audience_promise"],
                        t["rationale"],
                        t["priority_score"],
                        t["status"],
                        t["status_before_archive"],
                        t["created_at"],
                    ),
                )

            for rb in sq.execute("SELECT * FROM research_briefs").fetchall():
                cur.execute(
                    """
                    INSERT INTO research_briefs (
                      id, tenant_id, topic_id, summary, key_facts, source_leads, citations,
                      uncertainty_notes, fact_check_status, model_name, created_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        rb["id"],
                        rb["tenant_id"],
                        rb["topic_id"],
                        rb["summary"],
                        Jsonb(_parse_json(rb["key_facts"], [])),
                        Jsonb(_parse_json(rb["source_leads"], [])),
                        Jsonb(_parse_json(rb["citations"], [])),
                        Jsonb(_parse_json(rb["uncertainty_notes"], [])),
                        rb["fact_check_status"],
                        rb["model_name"],
                        rb["created_at"],
                    ),
                )

            for sc in sq.execute("SELECT * FROM scripts").fetchall():
                cur.execute(
                    """
                    INSERT INTO scripts (
                      id, tenant_id, topic_id, research_brief_id, title, hook, outline,
                      narration, visual_directions, estimated_duration_seconds, status,
                      approved_by, approved_at, created_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        sc["id"],
                        sc["tenant_id"],
                        sc["topic_id"],
                        sc["research_brief_id"],
                        sc["title"],
                        sc["hook"],
                        Jsonb(_parse_json(sc["outline"], [])),
                        sc["narration"],
                        Jsonb(_parse_json(sc["visual_directions"], [])),
                        sc["estimated_duration_seconds"],
                        sc["status"],
                        sc["approved_by"],
                        sc["approved_at"],
                        sc["created_at"],
                    ),
                )

            for vp in sq.execute("SELECT * FROM video_projects").fetchall():
                cur.execute(
                    """
                    INSERT INTO video_projects (
                      id, tenant_id, topic_id, script_id, status, shot_plan, output_path, qc_report, created_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        vp["id"],
                        vp["tenant_id"],
                        vp["topic_id"],
                        vp["script_id"],
                        vp["status"],
                        Jsonb(_parse_json(vp["shot_plan"], [])),
                        vp["output_path"],
                        Jsonb(_parse_json(vp["qc_report"], {})),
                        vp["created_at"],
                    ),
                )

            for a in sq.execute("SELECT * FROM assets").fetchall():
                cur.execute(
                    """
                    INSERT INTO assets (
                      id, tenant_id, project_id, scene_number, asset_type, source_url, creator,
                      license_name, attribution, license_expires_at, license_status,
                      license_checked_by, license_checked_at, created_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        a["id"],
                        a["tenant_id"],
                        a["project_id"],
                        a["scene_number"],
                        a["asset_type"],
                        a["source_url"],
                        a["creator"],
                        a["license_name"],
                        a["attribution"],
                        a["license_expires_at"],
                        a["license_status"],
                        a["license_checked_by"],
                        a["license_checked_at"],
                        a["created_at"],
                    ),
                )

            for ev in sq.execute("SELECT * FROM approval_events").fetchall():
                cur.execute(
                    """
                    INSERT INTO approval_events (
                      id, tenant_id, entity_type, entity_id, decision, reviewer, notes, created_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        ev["id"],
                        ev["tenant_id"],
                        ev["entity_type"],
                        ev["entity_id"],
                        ev["decision"],
                        ev["reviewer"],
                        ev["notes"],
                        ev["created_at"],
                    ),
                )

        pg.commit()
    sq.close()
    print(f"Migration finished at {datetime.now(timezone.utc).isoformat()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
