#!/usr/bin/env bash
set -euo pipefail

# Encrypted PostgreSQL 16 backup & retention script for MediFind & Remind V2.
# Usage:
#   DATABASE_URL="postgres://..." BACKUP_ENCRYPTION_PASSPHRASE="..." ./deploy/pg_backup.sh

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_ENCRYPTION_PASSPHRASE:?BACKUP_ENCRYPTION_PASSPHRASE is required}"

BACKUP_DIR="${BACKUP_DIR:-/var/backups/medifind}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/medifind_${TIMESTAMP}.dump.enc"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

echo "[pg_backup] Creating encrypted backup -> ${OUT_FILE}"
pg_dump --format=custom --no-owner --no-privileges "${DATABASE_URL}" \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_ENCRYPTION_PASSPHRASE -out "${OUT_FILE}"

chmod 600 "${OUT_FILE}"

echo "[pg_backup] Pruning encrypted backups older than ${RETENTION_DAYS} days"
find "${BACKUP_DIR}" -type f -name 'medifind_*.dump.enc' -mtime "+${RETENTION_DAYS}" -delete

echo "[pg_backup] Backup completed successfully."
