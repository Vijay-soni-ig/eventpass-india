# ExhibitTix — Staging Deployment Contract

## Purpose

Staging is the production-like verification environment between CI and production. It must use real infrastructure services where they materially affect production behavior, while keeping payment credentials and customer data isolated from production.

This repository provides a repeatable staging deployment contract. It does **not** create a hosted staging environment by itself; a staging host, PostgreSQL database, S3-compatible bucket, DNS, and secrets must still be provisioned outside Git.

## Required staging infrastructure

- A dedicated staging host/VM/container platform capable of running Docker Compose. Size it for the bundled ClamAV scanner (roughly 2 GB RAM for ClamAV alone; a 4 GB host is a sensible minimum).
- A dedicated PostgreSQL database. Never point staging at production.
- A dedicated S3-compatible object-storage bucket and credentials.
- Two DNS hostnames pointing to the staging host: frontend and API.
- Public inbound TCP ports 80 and 443 (and UDP 443 for HTTP/3).
- Secrets stored in the hosting provider/secret manager, not in Git.
- Optional Razorpay test credentials. If unavailable, keep the payment provider on the repository's mock/sandbox path and do not claim real Razorpay verification.

The staging Compose file bundles a `clamav` service (internal-only, port 3310) that the API reaches via `CLAMD_HOST=clamav`; `.env.staging.example` already sets this. On first start ClamAV downloads signatures and may take a few minutes to become ready; until then uploads fail closed. Use an external clamd instead only by changing `CLAMD_HOST`/`CLAMD_PORT`.

The staging Compose file now includes Caddy as the TLS ingress. Caddy obtains and renews certificates automatically when both hostnames resolve to the server and ports 80/443 are reachable. The frontend and API containers are not published directly to the public host ports.

## DNS and environment setup

1. Create DNS A records for the frontend hostname and API hostname pointing to the staging server's public IPv4 address. Add AAAA records only if IPv6 is configured and reachable.
2. Copy `.env.staging.example` to `.env.staging`.
3. Replace the example hostnames with your actual staging hostnames in `STAGING_FRONTEND_HOST`, `STAGING_API_HOST`, `STAGING_FRONTEND_URL`, and `STAGING_API_URL`.
4. Set all required database, JWT, and object-storage values using staging-only credentials.
5. Keep `.env.staging` out of Git. Prefer the hosting provider's secret manager when available.

## Deployment

From the repository root on the staging host:

```bash
cp .env.staging.example .env.staging
# Edit .env.staging with real staging hostnames and staging-only credentials.
docker compose --env-file .env.staging -f docker-compose.staging.yml config
docker compose --env-file .env.staging -f docker-compose.staging.yml up -d --build
```

The API container runs `prisma migrate deploy` before starting the application, matching the production container contract. Caddy persists certificates/configuration in named Docker volumes.

## Test site on one server

For trying the whole product with Razorpay **test** payments, on a phone, before launch. The real site can stay as it is.

1. Take a server with Ubuntu, Docker and at least 4 GB of memory. Allow only ports 22, 80 and 443.
2. Add two DNS A records that point to it, for example `test` and `test-api`. Leave every other record alone.
3. `cp .env.staging.example .env.staging`, then fill in:
   - the four `STAGING_*` host names and addresses, and `CORS_ORIGINS`;
   - `POSTGRES_PASSWORD` (`openssl rand -hex 24`) and `DATABASE_URL=postgresql://exhibittix:THAT_PASSWORD@postgres:5432/exhibittix`;
   - `JWT_SECRET`, `TICKET_QR_SECRET`, `TWO_FACTOR_ENCRYPTION_KEY` and `PAYMENT_CREDENTIALS_KEY`, each its own `openssl rand -base64 32`;
   - `PAYMENT_PROVIDER=razorpay` and the three `RAZORPAY_*` values of a **test** key;
   - the storage bucket, `RESEND_API_KEY` and `EMAIL_FROM`;
   - `NOTIFICATION_DISPATCHER_ENABLED=true`, and in `NOTIFICATION_EMAIL_ALLOWED_RECIPIENTS` the inboxes that may get email.
4. Start it, with the database and the email worker:

```bash
docker compose --env-file .env.staging -f docker-compose.staging.yml --profile database --profile notifications up -d --build
```

5. In Razorpay's test mode add the webhook `https://<test-api host>/api/webhooks/payments/razorpay` with the same secret.
6. Make yourself Super Admin. Sign up on the test site, find your user id, then run the grant once (two different names):

```bash
docker compose --env-file .env.staging -f docker-compose.staging.yml exec -T postgres psql -U exhibittix -d exhibittix -c "select id,email from users where email='YOU@EXAMPLE.COM';"
docker compose --env-file .env.staging -f docker-compose.staging.yml exec \
  -e ADMIN_GRANT_TARGET_USER_ID=THE_ID -e ADMIN_GRANT_EXPECTED_EMAIL=YOU@EXAMPLE.COM \
  -e ADMIN_GRANT_OPERATOR="Your name" -e ADMIN_GRANT_APPROVED_BY="Second person" \
  -e ADMIN_GRANT_CHANGE_ID=TEST-001 -e CONFIRM_PRODUCTION_ADMIN_GRANT=GRANT_SUPER_ADMIN_TO:THE_ID \
  api npm run provision:first-super-admin
```

7. Run the smoke verification below, then one full event from creating it to check-in.

The test site tells search engines to stay away. For a managed database leave out `--profile database` and put its address in `DATABASE_URL`.

## Required environment values

`DATABASE_URL`, `JWT_SECRET`, `STAGING_FRONTEND_HOST`, `STAGING_API_HOST`, `STAGING_FRONTEND_URL`, `STAGING_API_URL`, `STORAGE_S3_REGION`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID`, and `STORAGE_S3_SECRET_ACCESS_KEY` are mandatory.

Use separate staging secrets, database credentials, storage credentials, and domains from production.

## Smoke verification

After deployment:

```bash
node scripts/verify-staging.mjs https://staging-api.your-domain
```

The smoke check requires:

- `GET /api/health` → HTTP 200 and `ok=true`
- `GET /api/health/ready` → HTTP 200 and database `ready`

Then verify the frontend URL manually and run the normal Browser E2E suite against the staging frontend origin. Also verify the browser can reach the API hostname and that CORS permits only the configured frontend origin.

## Production-safety rules

- Never use production database credentials in staging.
- Never upload production customer files into staging.
- Never use production Razorpay credentials in staging.
- Never commit `.env.staging` or any secret values.
- Keep staging payment/provider webhooks isolated from production.
- Keep CORS restricted to the staging frontend origin.
- Treat staging as disposable: test data must be synthetic and recoverable.

## Definition of done

A staging environment is **real and verified** only when:

1. The host is provisioned and its firewall permits only required ports.
2. DNS resolves correctly for both staging hostnames.
3. HTTPS certificates are issued and valid.
4. PostgreSQL connectivity and migrations succeed.
5. S3-compatible object storage is reachable and upload/read/delete have been tested.
6. Health/readiness checks pass through the public API hostname.
7. Browser E2E passes against staging.
8. Logs and monitoring are visible for the staging services.

Until those external steps are completed, this repository change is **deployment-configured**, not a claim that staging already exists.

GitHub builds and starts this setup for every change to it, with stand-ins for the outside services, and uses the site in a browser (`.github/workflows/server-start.yml`, `scripts/server-check/README.md`). That covers the images, the settings, the start order and the browser rules, not points 1-3, 5 and 8 above.
