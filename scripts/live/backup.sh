#!/usr/bin/env bash
# Copies the live database to a file on the server (kept 7 days) and to the live storage bucket (kept 30 days).
# Run every night by cron; run it by hand before each update: bash scripts/live/backup.sh   (needs rclone)
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
get() { sed -n "s/^$1=//p" .env | tail -n 1; }
export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
RCLONE_CONFIG_R2_ACCESS_KEY_ID=$(get STORAGE_S3_ACCESS_KEY_ID)
RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=$(get STORAGE_S3_SECRET_ACCESS_KEY)
RCLONE_CONFIG_R2_ENDPOINT=$(get STORAGE_S3_ENDPOINT)
export RCLONE_CONFIG_R2_ACCESS_KEY_ID RCLONE_CONFIG_R2_SECRET_ACCESS_KEY RCLONE_CONFIG_R2_ENDPOINT
bucket=$(get STORAGE_S3_BUCKET)
folder=${BACKUP_FOLDER:-/var/backups/exhibittix-live}
umask 077
mkdir -p "$folder"
file=$folder/live-$(date -u +%F-%H%M%S).dump
bash scripts/live/compose.sh exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$file.part"
[ "$(head -c 5 "$file.part")" = PGDMP ] || { echo "The copy is not a database file."; exit 1; }
mv "$file.part" "$file"
rclone copy "$file" "R2:$bucket/db-backups/"
# Old copies go only after the new one is safely stored.
find "$folder" -name 'live-*.dump' -mtime +7 -delete
rclone delete "R2:$bucket/db-backups/" --include 'live-*.dump' --min-age 30d
echo "backup ok: $file"
