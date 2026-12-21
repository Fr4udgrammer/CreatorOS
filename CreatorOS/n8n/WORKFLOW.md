# n8n & YouTube Workflow Blueprints

CreatorOS Studio integrates bidirectionally with `n8n` (`http://127.0.0.1:5678`) so **n8n owns YouTube Google OAuth2 credentials** while CreatorOS orchestrates topic research, script approvals, open-source plugin rendering, and signed webhooks.

## Ready-to-Import Workflows (`n8n/workflows/`)
Import these JSON files directly in **n8n → Workflows → Import from File**:
1. `01-topic-to-script.json` — Automates topic generation and async job polling via `X-API-Key`.
2. `02-render-and-youtube-publish.json` — Triggered by CreatorOS `youtube.publish_requested` webhook (`http://n8n:5678/webhook/creatoros-youtube-publish`), downloads the rendered `.mp4` from `GET http://api:8000/api/v1/video-projects/{id}/media`, uploads to YouTube as `private`/`unlisted` with shot-plan chapters & credits, and notifies `POST http://api:8000/api/v1/webhooks/n8n`.
3. `03-youtube-analytics-and-transcript-sync.json` — Triggered by CreatorOS `youtube.sync_requested` webhook (`http://n8n:5678/webhook/creatoros-youtube-sync`) or schedule, fetches YouTube channel metrics, and posts `youtube.analytics_synced` back to CreatorOS.

## Setup Checklist
1. Create an `X-API-Key` in **Studio → Ops & Admin → API Keys** (or run `docker compose exec api ./app create-api-key --name n8n-prod --role editor`) and add it as an n8n **Header Auth** credential (`X-API-Key`).
2. Add your Google YouTube OAuth2 credential in n8n and select it in workflows `02` & `03`.
3. Activate workflows `02` & `03` in n8n and copy their **Production Webhook URLs** (`http://n8n:5678/webhook/creatoros-youtube-publish` and `http://n8n:5678/webhook/creatoros-youtube-sync`) into **Studio → Channels → YouTube & n8n Integration**.

## Upgrading n8n
The Compose image defaults to n8n `1.123.109` as a safe first upgrade stage from the former `1.85.4` pin. Do not jump straight from that database to 3.x. Follow the staged upgrade and backup steps in [`UPGRADE.md`](UPGRADE.md), reviewing the n8n migration reports before each major-version transition.
