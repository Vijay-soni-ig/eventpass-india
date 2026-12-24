# ExhibitTix — launch deployment checklist

One page to follow on deployment day, top to bottom. Tick each box only when you have seen the result yourself.
Deeper background lives in the linked docs; this page is the order of work.

Last checked against the code: 2026-12-13 (`main` at f223c59, after PR #1380). Added since 2026-12-04: Sign in with Google, event reminders, share previews, landing pages (see the notes marked "2026-12-13" below).

Prices, plans, add-ons, launch offers and platform fees are changed in the Platform dashboard, not in code:
see [Changing prices, plans, fees and offers](PRICING_AND_PLANS_ADMIN_GUIDE.md).

---

## 0. Accounts you need before starting

> Running everything on one VPS (database, scanner and HTTPS included)? Follow [HOSTINGER_VPS_SETUP.md](HOSTINGER_VPS_SETUP.md) for the server steps (it uses `docker-compose.vps.yml`), and this page for the rest.

| What | Why | Where |
|---|---|---|
| Domain + DNS access | `exhibittix.com` (web) and `api.exhibittix.com` (API) | your registrar |
| Managed PostgreSQL 16 with automated backups and point-in-time recovery | the database | e.g. AWS RDS, DigitalOcean, Neon, Supabase |
| S3-compatible bucket with versioning | uploaded logos, floor plans, documents | AWS S3, Cloudflare R2, DO Spaces |
| Razorpay **live** account for ExhibitTix (KYC done) | organizers pay you for plans | dashboard.razorpay.com |
| Resend account with the sending domain verified | every email: password reset, tickets, guest codes, cancellation notices | resend.com |
| Uptime monitor (UptimeRobot, Better Stack…) | alerts when the API is down | any |
| A server or container host that runs Docker Compose | runs `docker-compose.production.yml` | any VPS / cloud VM |

> Organizers' own ticket and stall money never touches the ExhibitTix Razorpay account: each organizer connects
> their own Razorpay inside the app (Plan & billing → Payments). The ExhibitTix account only collects plan fees.

---

## 1. Secrets and environment variables

Copy `.env.production.example` to `.env` on the server, next to `docker-compose.production.yml`, and fill it in.
Generate each secret separately: `openssl rand -base64 32`.

- [ ] `APP_BASE_URL`, `SITE_URL` = `https://exhibittix.com` (must be https; the API refuses to start otherwise)
- [ ] `VITE_API_URL`, `PUBLIC_API_BASE_URL` = `https://api.exhibittix.com`
- [ ] `CORS_ORIGINS` = the web origins only, comma-separated (`https://exhibittix.com,https://www.exhibittix.com`)
- [ ] `DATABASE_URL` with `sslmode=require`
- [ ] `JWT_SECRET` and `TICKET_QR_SECRET`: two different random values. Changing `JWT_SECRET` logs everyone out; changing `TICKET_QR_SECRET` voids every issued QR ticket.
- [ ] `PAYMENT_CREDENTIALS_KEY`: 32 random bytes, base64. **Store a copy in your password manager. Never change it** after the first organizer connects Razorpay, or their saved keys can no longer be decrypted.
- [ ] `RATE_LIMIT_TOPOLOGY=single-instance` (run exactly one API container until a shared rate-limit store exists)
- [ ] `TRUST_PROXY=true` when a load balancer / Caddy sits in front
- [ ] Scheduled jobs in the API container (hold and plan expiry, data clean-up, registration reports, weekly payout requests) now run by default when `NODE_ENV=production` (2026-12-22); you no longer need to set them. Set `NAME=false` only to switch one off. Details of the first one: `EVENT_TICKET_RESERVATION_EXPIRY_ENABLED`. This loop releases unpaid ticket holds and moves paid plans whose 12 months are over back to Free (limits already drop on time without it, but the stored plan and admin screens only update when it runs).

- [ ] `DATA_RETENTION_ENABLED` (on by default in production). Once a day it deletes login codes 7 days after they expire, read notifications older than a year, and expired sessions (DPDP storage limitation). Payments, orders and audit logs are never touched.
- [ ] Storage: `STORAGE_PROVIDER=s3` + bucket, region, keys, endpoint
- [ ] `REGISTRATION_REPORTS_ENABLED` (on by default in production). Every 15 minutes it emails due registration CSV reports (organizers opt in per event from the Registrations page; daily or Monday-weekly at 08:00 IST, to the organizer's own account only). Needs `RESEND_API_KEY`, `EMAIL_FROM` and `APP_BASE_URL`.
- [ ] Exchange rates for the display-only "approximate price" feature: the API fetches ECB reference rates from `api.frankfurter.dev` (no key) at most every 12 hours, so outbound HTTPS to that host must be allowed. Optional `EXCHANGE_RATES_URL` points at another Frankfurter-compatible source. If the feed is unreachable the site serves the last good rates for up to 7 days, then built-in fallback rates; payments are never affected.
- [ ] Malware scanning: `UPLOAD_MALWARE_SCAN_ENABLED=true`, `CLAMD_HOST` pointing at a reachable ClamAV daemon
- [ ] (2026-12-13) Sign in with Google, optional: create an OAuth client (type Web application) in Google Cloud Console, add `https://exhibittix.com` (and the `www` host if used) under **Authorized JavaScript origins**, and set `GOOGLE_CLIENT_ID` on the API container. Leave it empty and the Google button simply does not show. The CSP in `nginx-security-headers.conf` already allows Google's sign-in script and frame.
- [ ] (2026-12-13) WhatsApp reminders and campaigns are optional and need `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (see `ops/NOTIFICATION_DELIVERY_ROLLOUT.md`). Without them reminders still go by in-app and email.
- [ ] Never set `ALLOW_PLATFORM_COLLECTION`, `ALLOW_TEST_MODE_PAYMENTS` or `PAYMENT_PROVIDER=mock` in production

## 2. Razorpay (platform account, plan purchases)

See also `docs/ops/RAZORPAY_READINESS.md`.

- [ ] Razorpay dashboard → Account & Settings → API keys → generate **live** keys → set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`
- [ ] Webhooks → add `https://api.exhibittix.com/api/webhooks/payments/razorpay`
  - events: `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`, and for card disputes `payment.dispute.created`, `payment.dispute.under_review`, `payment.dispute.action_required`, `payment.dispute.won`, `payment.dispute.lost`, `payment.dispute.closed`
  - set a strong secret → `RAZORPAY_WEBHOOK_SECRET`
- [ ] `PAYMENT_PROVIDER=razorpay`. The API **will not start** in production with this set and any of the three Razorpay values missing, and it also refuses `mock` or an empty value. So the platform keys are required before go-live, even if you only sell Free plans at first.
- [ ] After deploy: buy the cheapest plan with a real card from a test organizer, confirm it activates, then refund it from Super Admin → Organizers → (organizer) → Subscription → Plan purchases → Refund. Confirm the plan returns to Free once Razorpay sends `refund.processed`.

Each organizer, inside the app, pastes their own key id, key secret and webhook secret, and adds the webhook URL the app shows them (`https://api.exhibittix.com/api/webhooks/payments/razorpay/accounts/<id>`) to their Razorpay dashboard with the same events (the four payment and refund ones, plus the `payment.dispute.*` ones).

## 3. Email (Resend)

See also `ops/NOTIFICATION_DELIVERY_ROLLOUT.md`.

- [ ] Resend → Domains → add `exhibittix.com` → add the SPF, DKIM (and DMARC) DNS records → wait for **Verified**
- [ ] Resend → API keys → create a "Sending access" key → `RESEND_API_KEY`
- [ ] `EMAIL_FROM=ExhibitTix <notifications@exhibittix.com>` (must be on the verified domain)
- [ ] `NOTIFICATION_DISPATCHER_ENABLED` (now `true` by default in `docker-compose.production.yml`) and start the worker profile (step 5). Without the worker, in-app/email notices (event cancelled, ticket issued…) stay queued.
- [ ] Super admins: sign in, open Platform > Settings > Sign-in security and turn on two-factor sign-in (save the recovery codes). Once every admin has done it, set `REQUIRE_ADMIN_2FA=true` so admins without it are refused. Secrets are encrypted with `TWO_FACTOR_ENCRYPTION_KEY` (falls back to `JWT_SECRET`): set it once and never rotate it without re-enrolling admins.
- [ ] Leave `NOTIFICATION_EMAIL_ALLOWED_RECIPIENTS` empty in production (it is only enforced in staging)
- [ ] Test: "Forgot password" for your own account → email arrives, link opens `https://exhibittix.com/...`
- [ ] Test: guest checkout email code arrives

Optional web push: `npx web-push generate-vapid-keys` → `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`.

## 4. Database and migrations

- [ ] Create the empty production database and user; allow connections only from the API host.
- [ ] Migrations run automatically: the API container runs `npx prisma migrate deploy` before it starts (see `server/Dockerfile`). Watch the first start's logs for `All migrations have been successfully applied`.
- [ ] Do **not** run `prisma/seed.ts` in production (it creates demo users with a shared password).
- [ ] The plan catalogue (Free, Starter, Growth, Growth Annual, Enterprise) and the 12 starter cities with photos come from migrations, not the seed. Check: `SELECT id FROM plans;` returns `plan-free` and `SELECT count(*) FROM cities WHERE image_url IS NOT NULL;` returns 12.
- [ ] Create the first Super Admin: sign up normally on the site, then run `npm run provision:first-super-admin` inside the API container with the `ADMIN_GRANT_*` and `CONFIRM_PRODUCTION_ADMIN_GRANT` variables the script asks for. It refuses to run if a super admin already exists.
- [ ] Upgrading an existing database later: take a backup first (step 6), deploy the new image, migrations apply on start. Every migration so far is additive; if a deploy fails, roll back the image, not the database.

## 5. Deploy

```bash
docker compose -f docker-compose.production.yml --env-file .env build
docker compose -f docker-compose.production.yml --env-file .env up -d
docker compose -f docker-compose.production.yml --env-file .env --profile notifications up -d notification-worker
```

- [ ] TLS terminates in front of the containers (Caddy, a load balancer, or Cloudflare). `docs/ops/STAGING_DEPLOYMENT.md` has a working Caddy setup to copy.
- [ ] `curl https://api.exhibittix.com/api/health` → `{"ok":true}`
- [ ] `curl https://api.exhibittix.com/api/health/ready` → 200 (database reachable)
- [ ] API log shows no `[startup]` warnings about RESEND, PAYMENT_CREDENTIALS_KEY or APP_BASE_URL
- [ ] (2026-12-13) Event reminders (evening before, morning of) are sent by the **notification worker** (step 5, `--profile notifications`). If the worker is not running, no reminder goes out. After the first live event is published, check the worker log for `event reminder` lines the evening before.
- [ ] (2026-12-13) Share previews: the frontend image must be rebuilt (the nginx rule is in `nginx.conf`). Test: paste an event link (`https://exhibittix.com/event/<id>`) into WhatsApp or the Facebook Sharing Debugger and confirm the event's own title, picture and date show, not the generic site card. Needs the `api` host name to resolve from the frontend container, as it does for `/sitemap.xml`.
- [ ] `https://exhibittix.com` loads, sign in works, `https://exhibittix.com/robots.txt` and `/sitemap.xml` load

## 6. Backups and restore drill

See `docs/ops/BACKUP_RESTORE_DRILL.md` for the full drill.

- [ ] Provider automated daily backups on, retention ≥ 14 days, point-in-time recovery on
- [ ] Bucket versioning on
- [ ] Extra logical backup: `npm run db:backup` (writes to `BACKUP_DIR`, keeps `BACKUP_RETENTION_DAYS`) on a daily cron, copied off the server
- [ ] **Restore drill before launch:** restore last night's backup into a scratch database with `npm run db:restore`, point a local API at it, log in and open an event. A backup that was never restored does not count.

## 7. Monitoring

See `docs/ops/MONITORING_ALERTING.md`.

- [ ] GitHub → Settings → Variables → `PRODUCTION_API_URL=https://api.exhibittix.com` (enables the 15-minute "Production Monitoring" workflow)
- [ ] **(a) Site-down alert (UptimeRobot, free, no code):** uptime check on `/api/health/ready` every 1–5 minutes, alerting your phone/email
  1. Go to uptimerobot.com → Register (free) → confirm your email → log in.
  2. Click **+ New monitor** → Monitor Type **HTTP(s)** → Friendly name `ExhibitTix API` → URL `https://api.exhibittix.com/api/health/ready` → Monitoring interval **5 minutes**.
  3. Under **Alert contacts to notify** tick your email (add your phone number for SMS/push via the UptimeRobot mobile app if you like) → **Create monitor**.
  4. Repeat once for the website: name `ExhibitTix site`, URL `https://exhibittix.com`.
  5. Test: pause nothing; just check both monitors show a green **Up**.
- [ ] **(b) Error alert emails (built in, uses the Resend account you already set up):** add one line to the API environment: `OPS_ALERT_EMAIL=you@example.com` (several addresses allowed, comma separated), restart the API. Nothing else is needed (it reuses `RESEND_API_KEY` and `EMAIL_FROM`). You then get a short email when: the API returns a server error (HTTP 5xx), a payment webhook from Razorpay is rejected after its signature was valid, a refund fails, or a background job fails. The same problem emails at most once every 15 minutes and says how many repeats were held back. Emails contain only ids (request id, refund id), never names, emails or card data. If `OPS_ALERT_EMAIL` is empty the feature is simply off. (2026-12-16) It also emails you if a customer paid at Razorpay but the payment is still unconfirmed here after 30 minutes (checked every 10 minutes when `PAYMENT_PROVIDER=razorpay`; turn off with `STUCK_PAYMENT_CHECK_ENABLED=false`). The same payment also shows as a red item on the admin dashboard. Fix: in the Razorpay dashboard open Webhooks, find the `payment.captured` event for that payment and resend it; the normal signature-checked path then confirms it (or refunds it if the hold had lapsed). The check never marks anything paid itself.
  - Test it once after launch: open `https://api.exhibittix.com/api/health/ready`; to trigger a real alert, stop the database container for a minute, open any event page, then start it again; check your inbox (and spam folder the first time).
- [ ] (2026-12-22) "What is waiting for you" email: the notification worker emails `OPS_ALERT_EMAIL` when payout requests, bank or KYC checks, exhibitor documents, event reviews, support tickets, data requests, disputes or stuck payments are waiting (on change at most every 3 hours, and once a day while anything waits; nothing waiting, no email). It needs the worker to be running and `RESEND_API_KEY`. Also in the worker: a weekly reminder to organizers whose exhibitor applications or refund requests have waited 3+ days. Payout requests now also show on the admin dashboard list.
- [ ] Container logs retained (Docker log rotation or a log service); payment webhook failures and `refund.failed` searched daily for the first weeks
- [ ] Daily for the first weeks: run `npm run reconcile:payments` in the API container (or call `GET /api/platform/payment-reconciliation` as Super Admin) and check there are no unmatched provider orders or refunds. See `docs/payment-reconciliation.md`.

## 8. Go-live smoke test (real money, small amounts)

- [ ] Organizer: sign up → connect own Razorpay (live keys) → create event with venue pin → publish
- [ ] Visitor: buy a ₹1–10 ticket → payment verified → QR ticket emailed and visible in My tickets
- [ ] Organizer: Check-in page → scan the ticket → "Check-in Successful"; scan again → "Already Checked In"
- [ ] Organizer: refund a second test ticket → money returns in Razorpay, ticket shows Refunded
- [ ] Exhibitor: book a stall → pay → booking confirmed
- [ ] Super Admin: dashboard numbers match what you just did

## 9. Still open at launch (known, not blockers for a soft launch)

- GST is **not** charged (CA advice, 2026-12-04). Revisit when ExhibitTix registers for GST.
- Single API instance only (`RATE_LIMIT_TOPOLOGY=single-instance`).
- Event times are date-only; a ticket order holds one ticket type.
