# Production Deployment Guide

## Prerequisites
- Linux VM (Ubuntu 22.04/24.04 or Debian 12+) with Docker Engine + Docker Compose v2
- DNS `A`/`AAAA` records pointing `CREATOROS_DOMAIN` (and optionally `N8N_DOMAIN`) to the host public IP
- Ports `80` and `443` open in firewall/security group (keep `5432`, `8000`, `8001`, and `5678` closed externally)

## 1. Configure Environment
```bash
cd CreatorOS
cp .env.example .env
chmod 600 .env
```
Generate strong random secrets (32+ bytes):
```bash
openssl rand -hex 32   # run separately for POSTGRES_PASSWORD, JWT_SECRET_KEY, API_KEY_PEPPER, N8N_ENCRYPTION_KEY
```
In `.env`, set:
- `APP_ENV=production`
- `COOKIE_SECURE=true`
- `CORS_ORIGINS=["https://studio.example.com"]`
- `ENABLE_API_DOCS=false`
- `CREATOROS_DOMAIN=studio.example.com`
- `N8N_DOMAIN=n8n.example.com`
- `OPENAI_API_KEY=sk-...`

## 2. Boot Production Stack
```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
```
The `migrate` service automatically runs `alembic upgrade head` before `api` and `worker` start.

## 3. Bootstrap Admin & n8n API Key
```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api \
  python -m app.cli bootstrap-admin --email owner@example.com --password "use-a-strong-passphrase"

docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api \
  python -m app.cli create-api-key --name n8n-production --role editor
```
Sign in at `https://studio.example.com` with the admin email and password.

## 4. Automated Backups
Schedule `scripts/backup_postgres.sh` via cron (daily at 02:30 UTC):
```cron
30 2 * * * cd /opt/CreatorOS && COMPOSE_FILE="docker-compose.yml" ./scripts/backup_postgres.sh >> /var/log/creatoros-backup.log 2>&1
```
Test restores periodically into a staging database using `scripts/restore_postgres.sh`.

## 5. Migrating Legacy Local SQLite Data (Optional)
If upgrading from the v0.2 SQLite starter:
```bash
docker compose exec -T api python scripts/migrate_sqlite_to_postgres.py --sqlite-path /path/to/creatoros.sqlite3
```
