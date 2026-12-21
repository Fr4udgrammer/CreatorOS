#!/usr/bin/env bash
set -euo pipefail

# Automated compressed PostgreSQL backup (CreatorOS + n8n databases).
# Schedule via cron/systemd timer, e.g. daily at 02:30 UTC.

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
POSTGRES_USER="${POSTGRES_USER:-creatoros}"
DATABASES=("${POSTGRES_DB:-creatoros}" "n8n")

mkdir -p "${BACKUP_DIR}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

for db_name in "${DATABASES[@]}"; do
  OUT_FILE="${BACKUP_DIR}/${db_name}-${TIMESTAMP}.dump"
  echo "Backing up database '${db_name}' to ${OUT_FILE}..."
  docker compose -f "${COMPOSE_FILE}" exec -T postgres \
    pg_dump -U "${POSTGRES_USER}" -Fc "${db_name}" > "${OUT_FILE}"
  chmod 600 "${OUT_FILE}"
done

echo "Pruning backups older than ${RETENTION_DAYS} days in ${BACKUP_DIR}..."
find "${BACKUP_DIR}" -type f -name "*.dump" -mtime +"${RETENTION_DAYS}" -delete
echo "Backup complete."
