#!/usr/bin/env bash
# "docker compose" for the live site, with all its files, so that no command can hit the test site by mistake.
# For example: bash scripts/live/compose.sh ps
# With TEST_FRONTEND_HOST in .env, the test site runs on this server too and the live gateway answers for it.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f .env ] || { echo "There is no .env here yet. Run: bash scripts/live/settings.sh"; exit 1; }
extra=()
if grep -q '^TEST_FRONTEND_HOST=.' .env; then extra=(-f docker-compose.with-test-site.yml); fi
exec docker compose -p exhibittix-live --env-file .env -f docker-compose.production.yml -f docker-compose.vps.yml "${extra[@]}" --profile notifications "$@"
