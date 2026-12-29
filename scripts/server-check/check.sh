#!/usr/bin/env bash
# The part of the server start-up check that needs no browser: run after everything is up and the browser part has made an
# event. Usage: scripts/server-check/check.sh <staging|production>   (needs COMPOSE, the full "docker compose ..." command)
set -euo pipefail

setup=$1
site=https://app.localhost
api=https://api.localhost
work=$(mktemp -d)
step() { echo; echo "== $*"; }
fail() { echo "::error::$*"; exit 1; }
sql() { $COMPOSE exec -T postgres psql -U exhibittix -d "${DB:-exhibittix}" -v ON_ERROR_STOP=1 -At -c "$1"; }

# Caddy signs *.localhost with its own authority; trusting it here means that a wrong certificate still fails.
$COMPOSE exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > "$work/root.crt"
export CURL_CA_BUNDLE="$work/root.crt" NODE_EXTRA_CA_CERTS="$work/root.crt"
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

step "Health and readiness"
node scripts/verify-staging.mjs "$api"

step "Plain http goes to https"
[ "$(status http://app.localhost/)" = 308 ] || fail "http is not redirected to https"

step "Security headers on the site, also on its files"
home=$(curl -s "$site/")
script=$(grep -o '/assets/[^"]*\.js' <<< "$home" | sed -n 1p)
for path in / "$script" /service-worker.js; do
  headers=$(curl -s -D - -o /dev/null "$site$path")
  for name in content-security-policy permissions-policy strict-transport-security x-content-type-options x-frame-options; do
    grep -qi "^$name:" <<< "$headers" || fail "$path has no $name header"
  done
done
if [ "$setup" = staging ]; then
  headers=$(curl -s -D - -o /dev/null "$site/")
  grep -qi '^x-robots-tag: noindex' <<< "$headers" || fail "the test site may show up in search results"
fi

step "A made-up address answers 404, a real page 200"
[ "$(status "$site/no-such-page-here")" = 404 ] || fail "a made-up address does not answer 404"
for path in $(grep -oE '<Route path="/?[a-z0-9/-]*"' src/App.tsx | cut -d'"' -f2 | grep '^/' | sort -u) /organizer/events; do
  answer=$(status "$site$path")
  [ "$answer" = 200 ] || fail "the page $path answers $answer"
done

step "Sitemap and link previews come from the API"
event=$(sql "select id from events where status = 'PUBLISHED' order by \"createdAt\" limit 1")
title=$(sql "select title from events where id = '$event'")
sitemap=$(curl -fsS "$site/sitemap.xml")
grep -q "$event" <<< "$sitemap" || fail "the sitemap does not list the published event"
preview=$(curl -fsS -A 'WhatsApp/2.23' "$site/event/$event")
grep -qF "$title" <<< "$preview" || fail "a shared link has no preview"

step "Only the pages for an organizer's own website may be shown in a frame, and only there"
embed=$(curl -s -D - "$site/embed/event/$event")
grep -qF "$title" <<< "$embed" || fail "the page for an organizer's website does not show the event"
grep -qi '^x-frame-options:' <<< "$embed" && fail "the page for an organizer's website can not be shown there"
grep -i '^content-security-policy:' <<< "$embed" | grep -qi "frame-ancestors 'self'" || fail "any website may show the page for an organizer's website"
curl -s -D - -o /dev/null "$site/event/$event" | grep -qi '^x-frame-options: deny' || fail "another website may show the event page in a frame"

step "Another website may not read the API"
curl -s -D - -o /dev/null -H 'Origin: https://attacker.example.com' "$api/api/health" | grep -qi '^access-control-allow-origin' && fail "the API answers other websites"

step "The background worker sends notices"
for attempt in $(seq 1 30); do
  waiting=$(sql "select count(*) from notification_intents where status in ('PENDING', 'PROCESSING') and available_at <= now()")
  handled=$(sql "select count(*) from notification_deliveries where status <> 'PENDING'")
  [ "$waiting" = 0 ] && [ "$handled" -gt 0 ] && break
  [ "$attempt" = 30 ] && fail "notices are not handled: $waiting waiting, $handled handled"
  sleep 2
done
echo "$handled notices handled"

step "The first Super Admin can be made, once"
email="server-check-admin@example.com"
signup=$(curl -fsS "$api/api/auth/signup" -H 'Content-Type: application/json' -d "{\"acceptedTerms\":true,\"email\":\"$email\",\"password\":\"ServerCheck#2026\",\"fullName\":\"Server Check Admin\",\"userType\":\"visitor\"}")
id=$(sql "select id from users where email = '$email'")
grant() {
  $COMPOSE exec -T -e ADMIN_GRANT_TARGET_USER_ID="$id" -e ADMIN_GRANT_EXPECTED_EMAIL="$email" \
    -e ADMIN_GRANT_OPERATOR="Person One" -e ADMIN_GRANT_APPROVED_BY="Person Two" \
    -e ADMIN_GRANT_CHANGE_ID=CHECK-001 -e CONFIRM_PRODUCTION_ADMIN_GRANT="GRANT_SUPER_ADMIN_TO:$id" \
    api npm run provision:first-super-admin
}
grant
grant > /dev/null 2>&1 && fail "a second first Super Admin was allowed"
token=$(curl -fsS "$api/api/auth/login" -H 'Content-Type: application/json' -d "{\"email\":\"$email\",\"password\":\"ServerCheck#2026\"}" | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
[ "$(status -H "Authorization: Bearer $token" "$api/api/platform/dashboard")" = 200 ] || fail "the Super Admin cannot open the platform dashboard"

step "A backup made with the guide's command can be restored, with everything in it"
# The same dump command as docs/ops/HOSTINGER_VPS_SETUP.md, section 9.
$COMPOSE exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$work/db.dump"
sql "create database restore_check"
$COMPOSE exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d restore_check --exit-on-error --no-owner' < "$work/db.dump"
count_all="select string_agg(t || '=' || (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', t), false, true, '')))[1]::text, E'\n' order by t) from (select tablename::text as t from pg_tables where schemaname = 'public') tables"
# What the worker writes between the dump and the count is left out.
sql "$count_all" | grep -vE '^(notification_|audit_logs)' > "$work/before"
DB=restore_check sql "$count_all" | grep -vE '^(notification_|audit_logs)' > "$work/after"
diff "$work/before" "$work/after" || fail "the restored database is not the same"
grep -E '^(users|events|event_tickets)=' "$work/after"
sql "drop database restore_check"

step "Everything comes back after a restart, and starting again changes nothing"
$COMPOSE restart api notification-worker
$COMPOSE up -d --wait --wait-timeout 300
node scripts/verify-staging.mjs "$api"
[ "$(status "$site/")" = 200 ] || fail "the site is not back after a restart"

echo; echo "The $setup setup starts and works."
