#!/usr/bin/env bash
# Fills in the live site's settings file (.env) on the server. Run it in the live folder: bash scripts/live/settings.sh
# It makes up the internal secrets by itself, asks for the keys of outside services without showing them, and leaves
# everything that is already filled in as it is, so it can be run again. It never prints a secret.
# To change one value later: bash scripts/live/settings.sh RAZORPAY_KEY_SECRET
set -euo pipefail
cd "$(dirname "$0")/../.."
file=.env
umask 077
[ -f "$file" ] || cp .env.production.example "$file"
chmod 600 "$file"

get() { sed -n "s/^$1=//p" "$file" | tail -n 1; }
put() {
  NAME=$1 VALUE=$2 awk 'BEGIN { n = ENVIRON["NAME"]; line = n "=" ENVIRON["VALUE"] }
    index($0, n "=") == 1 { if (!done) print line; done = 1; next } { print } END { if (!done) print line }' "$file" > "$file.new"
  mv "$file.new" "$file"
}
default() { [ -n "$(get "$1")" ] || put "$1" "$2"; }
# Keys may only hold letters and numbers: a $ or # would mean something else to docker.
# ask NAME "question" "what it must look like (regular expression)" "said when it does not" [shown]
ask() {
  local value again=${CHANGE:-}
  [ "$again" = "$1" ] || [ -z "$(get "$1")" ] || return 0
  while true; do
    if [ "${5:-}" = shown ]; then read -rp "$2: " value; else read -rsp "$2 (hidden): " value; echo; fi
    value=$(tr -d '[:space:]' <<< "$value")
    [[ "$value" =~ $3 ]] && break
    echo "  $4 Please try again."
  done
  put "$1" "$value"
}

CHANGE=${1:-}
case "$CHANGE" in
  "" | STORAGE_S3_BUCKET | STORAGE_S3_ENDPOINT | STORAGE_S3_ACCESS_KEY_ID | STORAGE_S3_SECRET_ACCESS_KEY | RESEND_API_KEY | OPS_ALERT_EMAIL | RAZORPAY_KEY_ID | RAZORPAY_KEY_SECRET | RAZORPAY_WEBHOOK_SECRET) ;;
  *) echo "$CHANGE can't be changed here."; exit 2 ;;
esac

default FRONTEND_HOST exhibittix.com
default API_HOST api.exhibittix.com
default CLAMD_HOST clamav
default STORAGE_S3_REGION auto
for name in JWT_SECRET TICKET_QR_SECRET TWO_FACTOR_ENCRYPTION_KEY PAYMENT_CREDENTIALS_KEY; do default "$name" "$(openssl rand -base64 32)"; done
default POSTGRES_PASSWORD "$(openssl rand -hex 24)"
[[ "$(get DATABASE_URL)" != *USER:PASSWORD@HOST* ]] || put DATABASE_URL "postgresql://exhibittix:$(get POSTGRES_PASSWORD)@postgres:5432/exhibittix"

ask STORAGE_S3_BUCKET "Cloudflare bucket name for the live site" '^[a-z0-9][a-z0-9.-]{2,62}$' "A bucket name has only small letters, numbers and dashes." shown
ask STORAGE_S3_ENDPOINT "Cloudflare address (https://....r2.cloudflarestorage.com)" '^https://[a-z0-9.-]+$' "It starts with https:// and has nothing after .com." shown
ask STORAGE_S3_ACCESS_KEY_ID "Cloudflare Access Key ID" '^[A-Za-z0-9]{16,}$' "That is not a whole key."
ask STORAGE_S3_SECRET_ACCESS_KEY "Cloudflare Secret Access Key" '^[A-Za-z0-9]{32,}$' "That is not a whole key."
ask RESEND_API_KEY "Resend key" '^re_[A-Za-z0-9_]{10,}$' "It starts with re_."
ask OPS_ALERT_EMAIL "Your email address for problem alerts" '^[^@]+@[^@]+\.[^@]+$' "That is not an email address." shown
ask RAZORPAY_KEY_ID "Razorpay LIVE Key ID" '^rzp_live_[A-Za-z0-9]+$' "It starts with rzp_live_. A test key does not work here."
ask RAZORPAY_KEY_SECRET "Razorpay LIVE Key Secret" '^[A-Za-z0-9]{16,}$' "That is not a whole key."
ask RAZORPAY_WEBHOOK_SECRET "Razorpay webhook secret (made up by you)" '^[A-Za-z0-9]{20,}$' "Use at least 20 letters and numbers, nothing else."

# The test site must never share its storage with the live site.
for other in ../exhibittix/.env.staging .env.staging; do
  if [ -f "$other" ] && grep -qx "STORAGE_S3_BUCKET=$(get STORAGE_S3_BUCKET)" "$other"; then
    echo "The test site uses the bucket $(get STORAGE_S3_BUCKET) too. Make a new one, then run: bash scripts/live/settings.sh STORAGE_S3_BUCKET"
    exit 1
  fi
done

echo
echo "All settings are filled in. Lengths only, no values:"
for name in JWT_SECRET TICKET_QR_SECRET TWO_FACTOR_ENCRYPTION_KEY PAYMENT_CREDENTIALS_KEY POSTGRES_PASSWORD STORAGE_S3_ACCESS_KEY_ID STORAGE_S3_SECRET_ACCESS_KEY RESEND_API_KEY RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET; do
  value=$(get "$name"); echo "  $name ${#value}"
done
echo "Site: https://$(get FRONTEND_HOST)  API: https://$(get API_HOST)  Bucket: $(get STORAGE_S3_BUCKET)"
