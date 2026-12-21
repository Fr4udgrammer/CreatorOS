#!/usr/bin/env bash
set -euo pipefail

# Restore a compressed pg_dump (.dump) backup into a target PostgreSQL database.
# Usage: ./scripts/restore_postgres.sh ./backups/creatoros-20261215T023000Z.dump creatoros

if [[ $# -lt 2 ]]; then
  echo "Usage: $0 <backup_file.dump> <target_database>" >&2
  exit 1
fi

BACKUP_FILE="$1"
TARGET_DB="$2"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
POSTGRES_USER="${POSTGRES_USER:-creatoros}"

if [[ ! -f "${BACKUP_FILE}" ]]; then
  echo "Backup file not found: ${BACKUP_FILE}" >&2
  exit 1
fi

echo "Restoring '${BACKUP_FILE}' into '${TARGET_DB}'..."
docker compose -f "${COMPOSE_FILE}" exec -T postgres \
  pg_restore -U "${POSTGRES_USER}" -d "${TARGET_DB}" --clean --if-exists --no-owner --no-privileges \
  < "${BACKUP_FILE}"

echo "Restore complete."
