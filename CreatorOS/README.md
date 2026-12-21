# CreatorOS — Production Editorial & Video Handoff Platform

Phase 1 (topic ideation, web-researched briefs, script drafting & human approval) and Phase 2 handoff (shot planning, asset license verification, manifest export), now running on **Laravel for Go**.

## Stack
- **Studio** (`studio/`): Laravel for Go (`go.laravel.com`) + Inertia v3, React 19, TypeScript, Tailwind CSS v4, Vite. Encrypted session + CSRF for the web UI; stateless hashed `X-API-Key` guard on `/api/v1/*` for n8n/automation. RBAC (`admin`, `editor`, `reviewer`), rate limiting, security headers.
- **AI engine**: OpenAI, Gemini, Anthropic, Ollama and OpenAI-compatible providers; keys encrypted at rest, SSRF-guarded base URLs, run telemetry in `agent_runs`.
- **Database**: PostgreSQL 16, idempotent Go migrations (`studio/database/migrations`).
- **Queue**: PostgreSQL-backed Laravel queue (`queue_jobs`, `failed_queue_jobs`) with idempotency, retries, cancellation, live SSE progress (`/jobs/{id}/stream`); `scheduler` runs `jobs:reap`.
- **Orchestration**: `n8n` on PostgreSQL. **Edge TLS**: Caddy (`docker-compose.prod.yml`).

## Quick Start
1. Copy `.env.example` to `.env`; set secrets, `APP_KEY` (`docker compose run --rm api ./app key:generate --show`) and `OPENAI_API_KEY`.
2. `docker compose up -d --build` (the `migrate` service applies migrations).
3. Bootstrap the admin and default channel:
   ```powershell
   docker compose exec api ./app bootstrap-admin --email admin@local.test --password "changeme-strong-pass"
   ```
4. Open `http://127.0.0.1:8001`. Create automation keys with `docker compose exec api ./app create-api-key`.

## Development
```powershell
cd studio
npm ci; npm run build
go vet ./...; go test ./...      # needs DATABASE_URL pointing to a PostgreSQL test DB
npm run check; npm run types:check
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATA_MODEL.md](docs/DATA_MODEL.md) and [docs/DEPLOYMENT_PROD.md](docs/DEPLOYMENT_PROD.md).
