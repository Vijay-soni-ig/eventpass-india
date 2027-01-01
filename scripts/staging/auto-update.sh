#!/usr/bin/env bash
# Keeps the TEST site on the newest merged code, without anybody typing a command.
#   bash scripts/staging/auto-update.sh --install   start checking every 5 minutes (run once, as root)
#   bash scripts/staging/auto-update.sh --remove    stop doing that
#   bash scripts/staging/auto-update.sh             check once, now
# Never for the live site: that one is updated by hand, after a backup.
set -Eeuo pipefail

cron_file=${CRON_FILE:-/etc/cron.d/exhibittix-test-update}
log_file=${LOG_FILE:-/var/log/exhibittix-test-update.log}

# In a function, so that git may replace this file while it runs.
main() {
  cd "$(dirname "$0")/../.."
  [ -f .env.staging ] || { echo "No .env.staging here: this is not the test site's folder."; exit 1; }

  case "${1:-}" in
    --install)
      echo "*/5 * * * * root PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin bash $PWD/scripts/staging/auto-update.sh >> $log_file 2>&1" > "$cron_file"
      chmod 644 "$cron_file"
      echo "The test site now updates itself. Log: $log_file"
      exit 0 ;;
    --remove)
      rm -f "$cron_file"
      echo "The test site no longer updates itself."
      exit 0 ;;
    "") ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac

  exec 9> .git/auto-update.lock
  flock -n 9 || exit 0 # the last update is still running

  git fetch -q origin main
  new=$(git rev-parse FETCH_HEAD)
  # The commit last tried, also when it failed: a commit that does not build is not built again every 5 minutes.
  [ "$(cat .git/auto-update.commit 2> /dev/null || true)" != "$new" ] || exit 0
  say "updating to ${new:0:7}"
  echo "$new" > .git/auto-update.commit
  trap 'say "FAILED on ${new:0:7}. The next merged change is tried again; to try this one again: rm .git/auto-update.commit"' ERR

  git merge -q --ff-only "$new"
  files=(-f docker-compose.staging.yml)
  # The live site on the same server answers for the test addresses (docs/ops/HOSTINGER_VPS_SETUP.md, section 12).
  if docker network inspect exhibittix-gateways > /dev/null 2>&1; then files+=(-f docker-compose.behind-live.yml); fi
  # Builds first and swaps after, so a failed build leaves the running site alone. --wait: until every health check passes.
  compose=(docker compose --env-file .env.staging "${files[@]}" --profile database --profile notifications)
  "${compose[@]}" build -q
  "${compose[@]}" up -d --wait --wait-timeout 600
  say "done ${new:0:7}"
  # Old versions of the images, and build leftovers of more than a week, would fill the disk.
  docker image prune -f > /dev/null
  docker builder prune -f --filter until=168h > /dev/null
  exit 0
}

say() { echo "$(date -u '+%F %T') UTC $*"; }

main "$@"
