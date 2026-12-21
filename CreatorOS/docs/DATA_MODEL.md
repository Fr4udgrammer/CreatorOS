# Data model

Schema is managed by **Alembic** (`api/alembic/versions/`) and mirrored for reference in `db/schema/001_initial.sql`.

- `tenants`: Workspace boundary (`tenant_id` scoped across all business tables).
- `users`: Team accounts with Argon2id password hashes and RBAC roles (`admin`, `editor`, `reviewer`).
- `user_sessions`: Revocable refresh token hashes with rotation and reuse detection.
- `api_keys`: HMAC-SHA256 hashed scoped API keys for `n8n` and external automation.
- `channels`: YouTube channel configuration, audience, and editorial style guide.
- `topics`: Candidate ideas, priority score, lifecycle status, and `status_before_archive` restore snapshot.
- `research_briefs`: Structured claims, cited web pages (`citations` JSONB), source leads, uncertainty notes, and human `fact_check_status`.
- `scripts`: Versioned drafts (`version_number`, `parent_script_id`), outline, narration, visual directions, and approval state.
- `approval_events`: Immutable decision history linked to `users` and actor labels.
- `video_projects`: Phase 2 production handoff linked to an approved script, scene shot plan, and readiness status (`planning` → `assets_pending` → `ready_to_render`).
- `assets`: Per-scene source URLs, creator, license terms, attribution, expiry, and human license check metadata.
- `jobs`: Durable PostgreSQL `FOR UPDATE SKIP LOCKED` job queue with `idempotency_key`, retry attempts, `cancel_requested`, and JSON result.
- `agent_runs`: AI observability trace capturing `job_id`, model, token usage (`prompt_tokens`, `completion_tokens`, `total_tokens`), `duration_ms`, and errors.
- `audit_logs`: Immutable security and workflow audit trail capturing actor, action, entity, IP address, and `X-Request-ID`.

## Laravel for Go additions
- Schema is created idempotently by studio/database/migrations (same 14 tables).
- users gains password, emember_token, updated_at.
- Framework tables: sessions (user_id VARCHAR for UUIDs), cache, queue_jobs, ailed_queue_jobs (named to avoid the domain jobs table).
