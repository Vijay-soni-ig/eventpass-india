#!/usr/bin/env bash
# Starts the gateways of the live site and the test site next to each other, as on one server, with stand-ins for the
# website and the API. Checks that every address reaches the right site, over https, with the visitor's own address, and
# that neither site can reach the other one's containers. Takes about a minute and builds nothing.
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
fail() { echo "::error::$*"; exit 1; }

node scripts/server-check/make-env.mjs production "$work/live.env"
node scripts/server-check/make-env.mjs staging "$work/test.env"
printf 'TEST_FRONTEND_HOST=test.localhost\nTEST_API_HOST=test-api.localhost\nSTUB=live\n' >> "$work/live.env"
sed -i 's/app\.localhost/test.localhost/g; s/api\.localhost/test-api.localhost/g' "$work/test.env"
echo STUB=test >> "$work/test.env"

live="docker compose -p check-live --env-file $work/live.env -f docker-compose.production.yml -f docker-compose.vps.yml -f docker-compose.with-test-site.yml -f scripts/server-check/compose.stub.yml"
test="docker compose -p check-test --env-file $work/test.env -f docker-compose.staging.yml -f docker-compose.behind-live.yml -f scripts/server-check/compose.stub.yml"
made_network=
cleanup() {
  $live down -v > /dev/null 2>&1 || true
  $test down -v > /dev/null 2>&1 || true
  [ -z "$made_network" ] || docker network rm exhibittix-gateways > /dev/null 2>&1 || true
}
trap cleanup EXIT
docker network inspect exhibittix-gateways > /dev/null 2>&1 || { docker network create exhibittix-gateways > /dev/null; made_network=1; }

$test up -d --no-deps frontend api caddy
$live up -d --no-deps frontend api caddy
for _ in $(seq 1 30); do $live exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > "$work/root.crt" 2> /dev/null && break; sleep 1; done
get() { curl -sS --noproxy localhost,.localhost --retry 8 --retry-delay 1 --retry-all-errors --cacert "$work/root.crt" --resolve "$1:443:127.0.0.1" "${@:2}" "https://$1/"; }

for pair in app.localhost=live-website api.localhost=live-api test.localhost=test-website test-api.localhost=test-api; do
  host=${pair%%=*} name=${pair#*=}
  # A visitor may send any X-Forwarded-For; it must not be believed.
  answer=$(get "$host" -H 'X-Forwarded-For: 6.6.6.6')
  grep -qx "Name: $name" <<< "$answer" || fail "$host does not reach the $name container: $answer"
  grep -qi '^X-Forwarded-Proto: https' <<< "$answer" || fail "$host does not say that the visitor uses https"
  from=$(sed -n 's/^X-Forwarded-For: //Ip' <<< "$answer" | tr -d '\r')
  echo "$host -> $name, visitor $from"
  [[ "$from" != *,* && "$from" != 6.6.6.6 ]] || fail "$host passes on a wrong visitor address: $from"
  [ -z "${visitor:-}" ] || [ "$from" = "$visitor" ] || fail "$host sees another visitor ($from) than the live site ($visitor)"
  visitor=$from
done
get test.localhost -D - -o /dev/null | grep -qi '^x-robots-tag: noindex' || fail "the test site may show up in search results"
get app.localhost -D - -o /dev/null | grep -qi '^x-robots-tag' && fail "the live site is hidden from search engines"

# Only the gateways may meet.
on_shared=$(docker network inspect exhibittix-gateways --format '{{range .Containers}}{{.Name}} {{end}}')
echo "On the shared network: $on_shared"
for name in $on_shared; do [[ "$name" == *-caddy-1 ]] || fail "$name is on the shared network"; done

# The live site stays up when the test site is stopped.
$test stop > /dev/null 2>&1
get app.localhost | grep -qx 'Name: live-website' || fail "the live site stops with the test site"
echo "The live site and the test site run on one server."
