# Architecture

```
Browser ──(session+CSRF)──► Caddy ──► api (Laravel for Go, Inertia React) ──► PostgreSQL 16
n8n / automation ─(X-API-Key)──────────────┘                                      ▲
                                      worker  (queue:work)  ───────────────────────┤
                                      scheduler (schedule:work → jobs:reap) ───────┘
```

- **api**: `./app serve`. Web routes (`routes/web.go`) use encrypted session + CSRF; `/api/v1/*` (`routes/api.go`) uses `auth.Via(apitokens.User)` with HMAC-SHA256 hashed API keys. Health: `/health/live`, `/health/ready`.
- **worker**: `./app queue:work` consumes `queue_jobs`; `CreatorJob` rows in the domain `jobs` table track status, attempts, cancellation and results. Browsers follow progress over SSE (`/jobs/{id}/stream`).
- **scheduler**: `./app schedule:work` runs `jobs:reap` to requeue or fail stale running jobs.
- **AI**: `ai/` dispatches to OpenAI, Gemini, Anthropic, Ollama or OpenAI-compatible endpoints; credentials are AES-encrypted with `APP_KEY`, base URLs pass SSRF checks, every call is logged to `agent_runs`.
- **Frontend**: `studio/resources/js` (Inertia pages, Tailwind v4, self-hosted DM Sans/DM Mono), built by Vite into `public/build`.
- **CLI**: `bootstrap-admin`, `create-api-key`, `jobs:reap`, plus standard `migrate`, `queue:*`, `schedule:*`.
