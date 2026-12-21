from __future__ import annotations

import logging
import signal
import time
from typing import Any
from uuid import uuid4

from app.config import get_settings
from app.db import close_pool, db, init_pool, jsonb
from app.logging_config import actor_var, configure_logging, tenant_id_var
from app.schemas.production import ProductionPlan
from app.schemas.research import ResearchResults
from app.schemas.scripts import ScriptResults
from app.schemas.topics import TopicResults
from app.services.audit import record_audit
from app.services.openai_service import (
    JobCancelledError,
    PermanentAIError,
    TransientAIError,
    resolve_provider_config,
    run_structured_agent,
)

logger = logging.getLogger("creatoros.worker")


def reap_stale_jobs() -> int:
    settings = get_settings()
    stale_seconds = settings.openai_timeout_seconds + 60
    with db() as conn:
        rows = conn.execute(
            """
            UPDATE jobs
            SET status = CASE WHEN attempts < max_attempts THEN 'queued' ELSE 'failed' END,
                run_after = CASE
                    WHEN attempts < max_attempts THEN now() + interval '5 seconds'
                    ELSE run_after
                END,
                finished_at = CASE WHEN attempts >= max_attempts THEN now() ELSE NULL END,
                error_message = 'Worker restarted before job completed'
            WHERE status = 'running'
              AND started_at < now() - (%s * interval '1 second')
            RETURNING id
            """,
            (stale_seconds,),
        ).fetchall()
    if rows:
        logger.warning("Reaped stale running jobs", extra={"count": len(rows)})
    return len(rows)


def claim_next_job() -> dict[str, Any] | None:
    with db() as conn:
        job = conn.execute(
            """
            SELECT * FROM jobs
            WHERE status = 'queued' AND run_after <= now()
            ORDER BY created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1
            """
        ).fetchone()
        if not job:
            return None
        updated = conn.execute(
            """
            UPDATE jobs
            SET status = 'running',
                attempts = attempts + 1,
                started_at = now()
            WHERE id = %s
            RETURNING *
            """,
            (job["id"],),
        ).fetchone()
        return updated


def _commit_unless_cancelled(
    job_id: str,
    tenant_id: str,
    callback: Any,
) -> dict[str, Any] | None:
    with db() as conn:
        state = conn.execute(
            "SELECT cancel_requested FROM jobs WHERE id = %s AND tenant_id = %s FOR UPDATE",
            (job_id, tenant_id),
        ).fetchone()
        if state and state["cancel_requested"]:
            conn.execute(
                """
                UPDATE jobs
                SET status = 'cancelled',
                    error_message = 'Cancelled by user before saving output',
                    finished_at = now()
                WHERE id = %s AND tenant_id = %s
                """,
                (job_id, tenant_id),
            )
            return None

        result = callback(conn)
        conn.execute(
            """
            UPDATE jobs
            SET status = 'succeeded',
                result = %s,
                error_message = NULL,
                finished_at = now()
            WHERE id = %s AND tenant_id = %s
            """,
            (jsonb(result), job_id, tenant_id),
        )
        return result


def _handle_topic_generate(job: dict[str, Any]) -> None:
    tenant_id = str(job["tenant_id"])
    payload = job["payload"]
    channel_id = str(payload["channel_id"])
    niche = payload["niche"]
    audience = payload["audience"]
    count = int(payload["count"])

    with db() as conn:
        channel = conn.execute(
            "SELECT id, style_guide FROM channels WHERE id = %s AND tenant_id = %s",
            (channel_id, tenant_id),
        ).fetchone()
        if not channel:
            raise PermanentAIError("Channel not found")

    provider_cfg_id = str(job["provider_config_id"]) if job.get("provider_config_id") else None
    result = run_structured_agent(
        tenant_id=tenant_id,
        agent_name="Topic Discovery",
        entity_type="channel",
        entity_id=channel_id,
        job_id=str(job["id"]),
        provider_config_id=provider_cfg_id,
        instructions=(
            "You are the CreatorOS Topic Discovery Agent. Propose original, useful YouTube "
            "explainer topics. Avoid clickbait, unsupported claims, repetitive templates, and "
            "ideas that depend on copying a creator. Score each idea 1-10 for audience value, "
            "originality, evergreen potential, and production feasibility."
        ),
        payload={
            "niche": niche,
            "audience": audience,
            "count": count,
            "style_guide": channel.get("style_guide", ""),
            "schema": {
                "topics": [
                    {
                        "title": "string",
                        "angle": "string",
                        "audience_promise": "string",
                        "rationale": "string",
                        "priority_score": "number",
                    }
                ]
            },
        },
        response_model=TopicResults,
    )
    topics = result.get("topics", [])
    if not topics:
        raise PermanentAIError("No topics returned")

    def _save(conn: Any) -> dict[str, Any]:
        saved_ids: list[str] = []
        for t in topics[:count]:
            row = conn.execute(
                """
                INSERT INTO topics (
                  id, tenant_id, channel_id, title, angle, audience_promise, rationale, priority_score
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id
                """,
                (
                    str(uuid4()),
                    tenant_id,
                    channel_id,
                    t["title"],
                    t["angle"],
                    t.get("audience_promise"),
                    t.get("rationale"),
                    t.get("priority_score"),
                ),
            ).fetchone()
            saved_ids.append(str(row["id"]))
        record_audit(
            conn,
            tenant_id=tenant_id,
            actor_type="worker",
            actor_id=str(job["id"]),
            actor_label=job["created_by"],
            action="topics.generated",
            entity_type="channel",
            entity_id=channel_id,
            metadata={"count": len(saved_ids), "topic_ids": saved_ids},
        )
        return {"topic_ids": saved_ids, "count": len(saved_ids)}

    _commit_unless_cancelled(str(job["id"]), tenant_id, _save)


def _handle_topic_research(job: dict[str, Any]) -> None:
    tenant_id = str(job["tenant_id"])
    topic_id = str(job["entity_id"])
    with db() as conn:
        topic = conn.execute(
            "SELECT * FROM topics WHERE id = %s AND tenant_id = %s",
            (topic_id, tenant_id),
        ).fetchone()
        if not topic:
            raise PermanentAIError("Topic not found")

    provider_cfg_id = str(job["provider_config_id"]) if job.get("provider_config_id") else None
    with db() as conn:
        resolved_provider = resolve_provider_config(conn, tenant_id, provider_cfg_id)
    model_used = resolved_provider.model_name if resolved_provider else get_settings().openai_model

    result = run_structured_agent(
        tenant_id=tenant_id,
        agent_name="Research and Fact Check",
        entity_type="topic",
        entity_id=topic_id,
        job_id=str(job["id"]),
        provider_config_id=provider_cfg_id,
        instructions=(
            "You are the CreatorOS Research and Fact-Checking Agent. Use web search to research "
            "this YouTube explainer. Prefer primary sources and recent authoritative evidence. "
            "Separate source-supported facts from hypotheses. Never fabricate URLs, quotations, "
            "statistics, or named sources. When uncertain, mark it explicitly. Source leads are "
            "follow-up search targets, not claims of completed verification. Cite the pages you "
            "actually use."
        ),
        payload={
            "topic": topic,
            "required_fields": {
                "summary": "string",
                "key_facts": [
                    {
                        "claim": "string",
                        "confidence": "high|medium|low",
                        "verification_needed": "boolean",
                        "suggested_primary_source": "string",
                    }
                ],
                "source_leads": [
                    {
                        "publisher_or_institution": "string",
                        "search_query": "string",
                        "why_relevant": "string",
                    }
                ],
                "uncertainty_notes": ["string"],
            },
        },
        response_model=ResearchResults,
        web_search=True,
    )
    citations = result.pop("_citations", [])

    def _save(conn: Any) -> dict[str, Any]:
        brief = conn.execute(
            """
            INSERT INTO research_briefs (
              id, tenant_id, topic_id, summary, key_facts, source_leads, citations,
              uncertainty_notes, model_name, created_by
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (
                str(uuid4()),
                tenant_id,
                topic_id,
                result.get("summary", ""),
                jsonb(result.get("key_facts", [])),
                jsonb(result.get("source_leads", [])),
                jsonb(citations),
                jsonb(result.get("uncertainty_notes", [])),
                model_used,
                job["created_by"],
            ),
        ).fetchone()
        conn.execute(
            """
            UPDATE topics
            SET status = CASE WHEN status = 'scripted' THEN 'scripted' ELSE 'researched' END,
                updated_at = now()
            WHERE id = %s AND tenant_id = %s
            """,
            (topic_id, tenant_id),
        )
        record_audit(
            conn,
            tenant_id=tenant_id,
            actor_type="worker",
            actor_id=str(job["id"]),
            actor_label=job["created_by"],
            action="research.generated",
            entity_type="topic",
            entity_id=topic_id,
            metadata={"research_brief_id": str(brief["id"]), "citation_count": len(citations)},
        )
        return {"research_brief_id": str(brief["id"]), "topic_id": topic_id, "citation_count": len(citations)}

    _commit_unless_cancelled(str(job["id"]), tenant_id, _save)


def _handle_script_create(job: dict[str, Any]) -> None:
    tenant_id = str(job["tenant_id"])
    topic_id = str(job["entity_id"])
    with db() as conn:
        topic = conn.execute(
            "SELECT * FROM topics WHERE id = %s AND tenant_id = %s",
            (topic_id, tenant_id),
        ).fetchone()
        brief = conn.execute(
            """
            SELECT * FROM research_briefs
            WHERE topic_id = %s AND tenant_id = %s
            ORDER BY created_at DESC LIMIT 1
            """,
            (topic_id, tenant_id),
        ).fetchone()
        if not topic or not brief:
            raise PermanentAIError("Topic or research brief not found")

    provider_cfg_id = str(job["provider_config_id"]) if job.get("provider_config_id") else None
    result = run_structured_agent(
        tenant_id=tenant_id,
        agent_name="Scriptwriter",
        entity_type="topic",
        entity_id=topic_id,
        job_id=str(job["id"]),
        provider_config_id=provider_cfg_id,
        instructions=(
            "You are the CreatorOS Scriptwriting Agent. Write an original 8-10 minute English "
            "YouTube explainer. Use a strong but honest opening, clear narrative progression, "
            "plain language, and a useful conclusion. Do not present uncertain claims as facts. "
            "Do not copy existing scripts. Add visual directions per section. The result must be "
            "review-ready, not automatically publishable."
        ),
        payload={
            "topic": topic,
            "research_brief": brief,
            "required_fields": {
                "title": "string",
                "hook": "string",
                "outline": [{"heading": "string", "purpose": "string"}],
                "narration": "string",
                "visual_directions": [{"section": "string", "visual": "string"}],
                "estimated_duration_seconds": "integer",
            },
        },
        response_model=ScriptResults,
    )

    def _save(conn: Any) -> dict[str, Any]:
        ver_row = conn.execute(
            """
            SELECT COALESCE(MAX(version_number), 0) + 1 AS next_ver
            FROM scripts WHERE topic_id = %s AND tenant_id = %s
            """,
            (topic_id, tenant_id),
        ).fetchone()
        next_ver = int(ver_row["next_ver"]) if ver_row else 1
        script = conn.execute(
            """
            INSERT INTO scripts (
              id, tenant_id, topic_id, research_brief_id, version_number, title, hook,
              outline, narration, visual_directions, estimated_duration_seconds, status
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'pending_review')
            RETURNING id
            """,
            (
                str(uuid4()),
                tenant_id,
                topic_id,
                str(brief["id"]),
                next_ver,
                result["title"],
                result["hook"],
                jsonb(result.get("outline", [])),
                result["narration"],
                jsonb(result.get("visual_directions", [])),
                result.get("estimated_duration_seconds"),
            ),
        ).fetchone()
        conn.execute(
            "UPDATE topics SET status = 'scripted', updated_at = now() WHERE id = %s AND tenant_id = %s",
            (topic_id, tenant_id),
        )
        record_audit(
            conn,
            tenant_id=tenant_id,
            actor_type="worker",
            actor_id=str(job["id"]),
            actor_label=job["created_by"],
            action="script.generated",
            entity_type="script",
            entity_id=str(script["id"]),
            metadata={"topic_id": topic_id, "version_number": next_ver},
        )
        return {"script_id": str(script["id"]), "topic_id": topic_id, "version_number": next_ver}

    _commit_unless_cancelled(str(job["id"]), tenant_id, _save)


def _handle_script_revise(job: dict[str, Any]) -> None:
    tenant_id = str(job["tenant_id"])
    previous_id = str(job["entity_id"])
    with db() as conn:
        previous = conn.execute(
            "SELECT * FROM scripts WHERE id = %s AND tenant_id = %s",
            (previous_id, tenant_id),
        ).fetchone()
        if not previous:
            raise PermanentAIError("Previous script not found")
        if previous["status"] != "changes_requested":
            raise PermanentAIError("Script is no longer in changes_requested status")
        topic = conn.execute(
            "SELECT * FROM topics WHERE id = %s AND tenant_id = %s",
            (str(previous["topic_id"]), tenant_id),
        ).fetchone()
        brief = (
            conn.execute(
                "SELECT * FROM research_briefs WHERE id = %s AND tenant_id = %s",
                (str(previous["research_brief_id"]), tenant_id),
            ).fetchone()
            if previous["research_brief_id"]
            else None
        )
        event = conn.execute(
            """
            SELECT notes FROM approval_events
            WHERE entity_type = 'script' AND entity_id = %s
              AND tenant_id = %s AND decision = 'changes_requested'
            ORDER BY created_at DESC LIMIT 1
            """,
            (previous_id, tenant_id),
        ).fetchone()
        if not topic or not brief:
            raise PermanentAIError("The script's topic or research brief is unavailable")

    notes = (
        event["notes"]
        if event and event["notes"]
        else "Improve the script while preserving its factual grounding and structure."
    )
    provider_cfg_id = str(job["provider_config_id"]) if job.get("provider_config_id") else None
    result = run_structured_agent(
        tenant_id=tenant_id,
        agent_name="Scriptwriter",
        entity_type="topic",
        entity_id=str(topic["id"]),
        job_id=str(job["id"]),
        provider_config_id=provider_cfg_id,
        instructions=(
            "You are revising a YouTube explainer script after human feedback. Preserve verified "
            "facts and clearly mark uncertainty. Address the revision notes directly, keep the "
            "script original, and return the full revised script as JSON."
        ),
        payload={
            "topic": topic,
            "research_brief": brief,
            "previous_script": previous,
            "revision_notes": notes,
            "required_fields": {
                "title": "string",
                "hook": "string",
                "outline": [{"heading": "string", "purpose": "string"}],
                "narration": "string",
                "visual_directions": [{"section": "string", "visual": "string"}],
                "estimated_duration_seconds": "integer",
            },
        },
        response_model=ScriptResults,
    )

    def _save(conn: Any) -> dict[str, Any]:
        ver_row = conn.execute(
            """
            SELECT COALESCE(MAX(version_number), 0) + 1 AS next_ver
            FROM scripts WHERE topic_id = %s AND tenant_id = %s
            """,
            (str(topic["id"]), tenant_id),
        ).fetchone()
        next_ver = int(ver_row["next_ver"]) if ver_row else 1
        script = conn.execute(
            """
            INSERT INTO scripts (
              id, tenant_id, topic_id, research_brief_id, parent_script_id, version_number,
              title, hook, outline, narration, visual_directions, estimated_duration_seconds, status
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'pending_review')
            RETURNING id
            """,
            (
                str(uuid4()),
                tenant_id,
                str(topic["id"]),
                str(brief["id"]),
                previous_id,
                next_ver,
                result["title"],
                result["hook"],
                jsonb(result.get("outline", [])),
                result["narration"],
                jsonb(result.get("visual_directions", [])),
                result.get("estimated_duration_seconds"),
            ),
        ).fetchone()
        conn.execute(
            "UPDATE topics SET status = 'scripted', updated_at = now() WHERE id = %s AND tenant_id = %s",
            (str(topic["id"]), tenant_id),
        )
        record_audit(
            conn,
            tenant_id=tenant_id,
            actor_type="worker",
            actor_id=str(job["id"]),
            actor_label=job["created_by"],
            action="script.revised",
            entity_type="script",
            entity_id=str(script["id"]),
            metadata={"revision_of": previous_id, "version_number": next_ver},
        )
        return {"script_id": str(script["id"]), "revision_of": previous_id, "version_number": next_ver}

    _commit_unless_cancelled(str(job["id"]), tenant_id, _save)


def _handle_production_plan(job: dict[str, Any]) -> None:
    tenant_id = str(job["tenant_id"])
    project_id = str(job["entity_id"])
    with db() as conn:
        project = conn.execute(
            "SELECT * FROM video_projects WHERE id = %s AND tenant_id = %s",
            (project_id, tenant_id),
        ).fetchone()
        if not project:
            raise PermanentAIError("Production project not found")
        if project["shot_plan"]:
            def _already(c: Any) -> dict[str, Any]:
                _ = c
                return {"project_id": project_id, "shot_count": len(project["shot_plan"])}

            _commit_unless_cancelled(str(job["id"]), tenant_id, _already)
            return
        script = conn.execute(
            "SELECT * FROM scripts WHERE id = %s AND tenant_id = %s",
            (str(project["script_id"]), tenant_id),
        ).fetchone()
        if not script or script["status"] != "approved":
            raise PermanentAIError("Production planning requires an approved script")

    provider_cfg_id = str(job["provider_config_id"]) if job.get("provider_config_id") else None
    result = run_structured_agent(
        tenant_id=tenant_id,
        agent_name="Production Planner",
        entity_type="video_project",
        entity_id=project_id,
        job_id=str(job["id"]),
        provider_config_id=provider_cfg_id,
        instructions=(
            "You are the CreatorOS Production Planner. Turn the approved script into a practical "
            "shot plan. Preserve its claims, intent, and order. Divide it into visual scenes with "
            "concise narration cues, specific visual briefs, feasible durations, and short "
            "optional on-screen text. Suggest asset types only; do not claim to have sourced or "
            "licensed media and do not invent new factual claims."
        ),
        payload={
            "script": script,
            "schema": {
                "shots": [
                    {
                        "section": "string",
                        "narration_cue": "string",
                        "visual_brief": "string",
                        "suggested_asset_type": "video|image|graphic|screen_recording|animation",
                        "duration_seconds": "integer",
                        "on_screen_text": ["string"],
                    }
                ]
            },
        },
        response_model=ProductionPlan,
    )

    def _save(conn: Any) -> dict[str, Any]:
        shots = result["shots"]
        conn.execute(
            """
            UPDATE video_projects
            SET shot_plan = %s,
                status = 'assets_pending',
                updated_at = now()
            WHERE id = %s AND tenant_id = %s AND shot_plan = '[]'::jsonb
            """,
            (jsonb(shots), project_id, tenant_id),
        )
        record_audit(
            conn,
            tenant_id=tenant_id,
            actor_type="worker",
            actor_id=str(job["id"]),
            actor_label=job["created_by"],
            action="production.plan_generated",
            entity_type="video_project",
            entity_id=project_id,
            metadata={"shot_count": len(shots)},
        )
        return {"project_id": project_id, "shot_count": len(shots)}

    _commit_unless_cancelled(str(job["id"]), tenant_id, _save)


_HANDLERS = {
    "topic_generate": _handle_topic_generate,
    "topic_research": _handle_topic_research,
    "script_create": _handle_script_create,
    "script_revise": _handle_script_revise,
    "production_plan": _handle_production_plan,
}


def process_job(job: dict[str, Any]) -> None:
    job_id = str(job["id"])
    tenant_id = str(job["tenant_id"])
    t_tok = tenant_id_var.set(tenant_id)
    a_tok = actor_var.set(f"worker:{job['job_type']}")
    try:
        handler = _HANDLERS.get(job["job_type"])
        if not handler:
            raise PermanentAIError(f"Unsupported job type: {job['job_type']}")
        logger.info("Processing job", extra={"job_id": job_id, "job_type": job["job_type"]})
        handler(job)
    except JobCancelledError:
        with db() as conn:
            conn.execute(
                """
                UPDATE jobs
                SET status = 'cancelled',
                    error_message = 'Cancelled by user',
                    finished_at = now()
                WHERE id = %s AND tenant_id = %s
                """,
                (job_id, tenant_id),
            )
        logger.info("Job cancelled", extra={"job_id": job_id})
    except TransientAIError as exc:
        attempts = int(job["attempts"])
        max_attempts = int(job["max_attempts"])
        with db() as conn:
            if attempts < max_attempts:
                backoff_sec = 15 * attempts
                conn.execute(
                    """
                    UPDATE jobs
                    SET status = 'queued',
                        run_after = now() + (%s * interval '1 second'),
                        error_message = %s
                    WHERE id = %s AND tenant_id = %s
                    """,
                    (backoff_sec, str(exc)[:2000], job_id, tenant_id),
                )
                logger.warning(
                    "Job transient failure; re-queued",
                    extra={"job_id": job_id, "attempt": attempts, "backoff_sec": backoff_sec},
                )
            else:
                conn.execute(
                    """
                    UPDATE jobs
                    SET status = 'failed',
                        error_message = %s,
                        finished_at = now()
                    WHERE id = %s AND tenant_id = %s
                    """,
                    (str(exc)[:2000], job_id, tenant_id),
                )
                logger.error("Job failed after max attempts", extra={"job_id": job_id})
    except Exception as exc:
        with db() as conn:
            conn.execute(
                """
                UPDATE jobs
                SET status = 'failed',
                    error_message = %s,
                    finished_at = now()
                WHERE id = %s AND tenant_id = %s
                """,
                (str(exc)[:2000], job_id, tenant_id),
            )
        logger.exception("Job failed permanently", extra={"job_id": job_id})
    finally:
        tenant_id_var.reset(t_tok)
        actor_var.reset(a_tok)


def run_once() -> bool:
    job = claim_next_job()
    if not job:
        return False
    process_job(job)
    return True


def main() -> None:
    settings = get_settings()
    configure_logging(settings.log_level)
    init_pool()

    stop = False

    def _handle_signal(_signum: int, _frame: Any) -> None:
        nonlocal stop
        stop = True

    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)

    logger.info("CreatorOS worker started")
    reap_stale_jobs()
    try:
        while not stop:
            worked = run_once()
            if not worked:
                time.sleep(settings.worker_poll_interval_seconds)
    finally:
        close_pool()
        logger.info("CreatorOS worker stopped")


if __name__ == "__main__":
    main()
