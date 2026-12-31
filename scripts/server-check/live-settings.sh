#!/usr/bin/env bash
# Runs scripts/live/settings.sh in an empty folder with made-up answers. Starts nothing.
set -euo pipefail
cd "$(dirname "$0")/../.."
fail() { echo "::error::$*"; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
mkdir -p "$work/live/scripts" "$work/exhibittix"
cp -r scripts/live "$work/live/scripts/"
cp .env.production.example docker-compose.*.yml "$work/live/"
cd "$work/live"
word() { openssl rand -hex "$1"; }
s3=$(word 32) resend=re_$(word 12) secret=$(word 12) webhook=$(word 16)
printf '%s\n' site-live https://account.r2.cloudflarestorage.com "$(word 16)" "$s3" "$resend" me@example.com \
  "rzp_test_$(word 7)" "rzp_live_$(word 7)" "$secret" "$webhook" | bash scripts/live/settings.sh > ../said 2>&1
grep -q "A test key does not work here" ../said || fail "a Razorpay test key was taken"
for value in "$s3" "$resend" "$secret" "$webhook" $(sed -n 's/^\(JWT_SECRET\|POSTGRES_PASSWORD\)=//p' .env); do
  grep -qF "$value" .env || fail "a value is not in the settings file"
  ! grep -qF "$value" ../said || fail "a secret was printed"
done
[ "$(stat -c %a .env)" = 600 ] || fail "others can read the settings file"
bash scripts/live/compose.sh config -q || fail "docker does not accept the settings"
cp .env ../before
bash scripts/live/settings.sh < /dev/null > /dev/null || fail "a second run asks again"
cmp -s .env ../before || fail "a second run changed the settings"
echo STORAGE_S3_BUCKET=site-live > ../exhibittix/.env.staging
! bash scripts/live/settings.sh < /dev/null > /dev/null || fail "the live site may share the test site's bucket"
echo "The live settings script works."
