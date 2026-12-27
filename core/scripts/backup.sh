#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
DIR="${BACKUP_DIR:-backups}"
KEEP="${BACKUP_KEEP:-14}"
mkdir -p "$DIR"
STAMP=$(date -u +%Y%m%d-%H%M%S)
OUT="$DIR/euc-$STAMP.sql.gz"
docker compose exec -T db pg_dump -U euc -d euc | gzip > "$OUT"
echo "Backup written: $OUT"
ls -1t "$DIR"/euc-*.sql.gz | tail -n +"$((KEEP + 1))" | xargs -r rm -f
echo "Restore with: gunzip -c $OUT | docker compose exec -T db psql -U euc -d euc"
