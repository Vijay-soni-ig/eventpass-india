# ExhibitTix on one Hostinger VPS — setup guide

Written for someone who has never run a server. Do the steps in order. Where it says **"you should see"**, stop and check before going on.
Domain and DNS stay at BigRock. Everything else (website, API, database, scanner, background worker, HTTPS) runs on one Hostinger VPS using `docker-compose.production.yml` plus `docker-compose.vps.yml`.

> Status: GitHub builds and starts this same setup for every change to it and uses the site in a browser (`.github/workflows/server-start.yml`), with stand-ins for the domain, the storage bucket, Razorpay and email. It has not run on a real server with the real services yet, so treat the first run as a dry run and send any error text to the project thread.

## 0. What you need before you start

| Item | Notes |
|---|---|
| Hostinger **VPS** plan **KVM 2** (2 CPU, 8 GB RAM) | Not "Web hosting" or "Business hosting". 4 GB is the minimum; the virus scanner uses about 2 GB. Check the renewal price at checkout. |
| Cloudflare account with an **R2** bucket (free tier) | Uploaded logos and floor plans. The API refuses to run in production without S3-style storage. |
| Resend account, `exhibittix.com` verified | Every email. See checklist section 3. |
| Razorpay keys | Live keys. Test payments are refused here on purpose; do the dry run on a test site first (`STAGING_DEPLOYMENT.md`, "Test site on one server"). |
| A new read-only GitHub token | GitHub → Settings → Developer settings → Fine-grained tokens → only the `eventpass-india` repo → permission "Contents: Read-only". Never reuse a token that has been pasted into a chat. |
| A password manager | You will create about eight secrets. Store each one. |

## 1. Buy and create the server

1. hostinger.com/in → **VPS hosting** → **KVM 2** → pick the term → pay (UPI or card).
2. In hPanel (Hostinger's control panel) → **VPS** → **Set up**.
3. Operating system: **Ubuntu 24.04 with Docker** (a ready-made template). If you only see plain Ubuntu, pick it and ask in the thread; installing Docker is one extra command.
4. Location: **India** if offered, otherwise the nearest.
5. Set a strong root password (store it) and wait until the status shows **Running**.
6. Note the server's **IPv4 address**. You should see it on the VPS overview page.

## 2. Open the server's command window

hPanel → your VPS → **Browser terminal**. You should see a black window with a prompt. Everything below in grey boxes is typed there, one box at a time.

Turn on the firewall (only web traffic and your own login are allowed in):

```bash
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp && ufw --force enable
```

## 3. Download the app

```bash
cd /opt && git clone https://github.com/Vijay-soni-ig/eventpass-india.git exhibittix && cd exhibittix
```

When it asks for a username, type `Vijay-soni-ig`. For the password, paste the read-only token. You should see the folder fill with files; `ls` lists `docker-compose.production.yml` and `docker-compose.vps.yml`.

## 4. Fill in the settings file

```bash
cp .env.production.example .env && nano .env
```

`nano` is a simple editor: arrow keys to move, **Ctrl+O then Enter** to save, **Ctrl+X** to leave. Make a new random secret for each line below with `openssl rand -base64 32` (run it in a second terminal tab, copy the result, store it in your password manager).

| Setting | Value |
|---|---|
| `JWT_SECRET`, `TICKET_QR_SECRET`, `PAYMENT_CREDENTIALS_KEY`, `TWO_FACTOR_ENCRYPTION_KEY` | four different random values. Keep a copy of the last two forever and never change them. |
| `POSTGRES_PASSWORD` (add this line) | a random password using only letters and numbers: `openssl rand -hex 24` |
| `DATABASE_URL` | `postgresql://exhibittix:` + that same password + `@postgres:5432/exhibittix` (no `sslmode`; the database is inside the server). |
| `FRONTEND_HOST`, `API_HOST` (add these lines) | `exhibittix.com` and `api.exhibittix.com` |
| `CLAMD_HOST` | `clamav` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | from Razorpay. The webhook secret is the one you type when you add the webhook (step 8). |
| `STORAGE_S3_*` | from Cloudflare R2 (bucket name, access key id and secret, region `auto`, endpoint `https://<account id>.r2.cloudflarestorage.com`). |
| `RESEND_API_KEY`, `EMAIL_FROM`, `OPS_ALERT_EMAIL` | Resend key, `ExhibitTix <notifications@exhibittix.com>`, and your own email for problem alerts. |
| URLs already in the file | check `APP_BASE_URL`, `SITE_URL`, `VITE_API_URL`, `PUBLIC_API_BASE_URL` and `CORS_ORIGINS` say `exhibittix.com` / `api.exhibittix.com`. |

Lock the file so only the server can read it: `chmod 600 .env`.

## 5. Point the domain at the server (BigRock)

BigRock → **Domain Management** → `exhibittix.com` → **DNS / Manage DNS records**. Add or change:

| Type | Host | Points to |
|---|---|---|
| A | `@` (or blank) | the server IPv4 |
| A | `api` | the server IPv4 |
| A | `www` | the server IPv4 |

**Do not touch MX, TXT or CNAME records** that BigRock created for email. Changing the `@` A record **replaces the current "opening soon" page**, so do this step only when you are ready to see the real site. DNS can take from a few minutes to a few hours to spread.

## 6. Start everything

```bash
docker compose -f docker-compose.production.yml -f docker-compose.vps.yml --env-file .env --profile notifications up -d --build
```

The first run builds the app and takes roughly 5 to 10 minutes. Then:

```bash
docker compose -f docker-compose.production.yml -f docker-compose.vps.yml --env-file .env --profile notifications ps
```

You should see `api`, `frontend`, `postgres`, `clamav`, `caddy` and `notification-worker` all **running**, and `api` **healthy**. `clamav` can take a few extra minutes before it is ready; until then uploads fail on purpose.
If the `api` keeps restarting, run `docker compose -f docker-compose.production.yml -f docker-compose.vps.yml --env-file .env logs api --tail 60` and send the last lines to the thread (hide any secrets). The database tables are created automatically on first start.

Check the site. In a browser open `https://api.exhibittix.com/api/health` — you should see `{"ok":true}`; then `https://exhibittix.com` — the real ExhibitTix site.

## 7. Create your Super Admin

1. Sign up on `https://exhibittix.com` with your own email.
2. Find your user id: `docker compose -f docker-compose.production.yml -f docker-compose.vps.yml --env-file .env exec -T postgres psql -U exhibittix -d exhibittix -c "select id,email from users where email='YOU@EXAMPLE.COM';"`
3. Run the one-time grant (needs two different names, one who does it and one who approves it; use a real second person where you can):

```bash
docker compose -f docker-compose.production.yml -f docker-compose.vps.yml --env-file .env exec \
  -e ADMIN_GRANT_TARGET_USER_ID=THE_ID -e ADMIN_GRANT_EXPECTED_EMAIL=YOU@EXAMPLE.COM \
  -e ADMIN_GRANT_OPERATOR="Your name" -e ADMIN_GRANT_APPROVED_BY="Second person" \
  -e ADMIN_GRANT_CHANGE_ID=LAUNCH-001 -e CONFIRM_PRODUCTION_ADMIN_GRANT=GRANT_SUPER_ADMIN_TO:THE_ID \
  api npm run provision:first-super-admin
```

Do **not** run the seed; it creates demo users.

## 8. Razorpay webhook

Razorpay dashboard → Webhooks → add `https://api.exhibittix.com/api/webhooks/payments/razorpay`, the events listed in `LAUNCH_DEPLOYMENT_CHECKLIST.md` section 2, and the same secret you put in `RAZORPAY_WEBHOOK_SECRET`.

## 9. Backups (do not skip)

Real payments are stored in this database. Two layers:

1. **Hostinger backups:** hPanel → VPS → **Backups** → turn on automatic backups / weekly snapshots if your plan has them.
2. **Nightly database dump** kept 14 days on the server. Open the cron editor with `crontab -e` and add this single line:

```
15 2 * * * cd /opt/exhibittix && mkdir -p /var/backups/exhibittix && docker compose -f docker-compose.production.yml -f docker-compose.vps.yml --env-file .env exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > /var/backups/exhibittix/db-$(date +\%F).dump
```

A backup on the same disk does not survive losing the server, so also copy `/var/backups/exhibittix` off the server (for example to the R2 bucket with `rclone`) — ask in the thread and this gets set up. **Practise one restore before launch** (`BACKUP_RESTORE_DRILL.md`); an untested backup does not count.

## 10. Updating later

```bash
cd /opt/exhibittix && git pull && docker compose -f docker-compose.production.yml -f docker-compose.vps.yml --env-file .env --profile notifications up -d --build
```

Take a backup first. Database changes apply automatically on start.

The **test** site can do this by itself: `cd /opt/exhibittix && git pull && bash scripts/staging/auto-update.sh --install` (once). Every 5 minutes it looks for newly merged code, builds it, and swaps it in; a build that fails leaves the running site alone. Log: `/var/log/exhibittix-test-update.log`; `--remove` turns it off. The live site is always updated by hand, after a backup.

## 11. After it works

Continue with `LAUNCH_DEPLOYMENT_CHECKLIST.md`: sections 3 (email test), 6 (restore drill), 7 (UptimeRobot) and 8 (small real-money smoke test). Keep running **exactly one** API container (`RATE_LIMIT_TOPOLOGY=single-instance`).

## Honest limits of this setup

- One server means a short outage when it reboots or you update.
- The database lives on the same server as the app. If you later want automatic point-in-time recovery, move to a managed Postgres and change only `DATABASE_URL`.
- Not yet run on a real VPS with the real domain, storage, Razorpay and email. The rest is checked on GitHub (`scripts/server-check/README.md`).

## 12. Live site and test site on one server

Both sites can run on one KVM 2. They live in two folders with two databases and two storage buckets:

| | Folder | Settings | Command |
|---|---|---|---|
| Test | `/opt/exhibittix` | `.env.staging` | `docker compose --env-file .env.staging -f docker-compose.staging.yml -f docker-compose.behind-live.yml --profile database --profile notifications ...` |
| Live | `/opt/exhibittix-live` | `.env` | `bash scripts/live/compose.sh ...` |

The live gateway owns ports 80 and 443 and hands requests for the test addresses to the test site's gateway. Only the two gateways share a network. **Never** start the live files from the test folder: both would be one Docker project and the live start would replace the test site's containers.

1. Memory: two virus scanners and a build need room. `fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab`
2. Live folder: `git clone https://github.com/Vijay-soni-ig/eventpass-india.git /opt/exhibittix-live && cd /opt/exhibittix-live`
3. Settings: `bash scripts/live/settings.sh`. It makes up the internal secrets, asks for the outside keys without showing them, and refuses test keys and the test site's bucket.
4. The test addresses, so that the live gateway answers for them: `printf 'TEST_FRONTEND_HOST=test.exhibittix.com\nTEST_API_HOST=test-api.exhibittix.com\n' >> .env`
5. Build first, while the test site still runs: `bash scripts/live/compose.sh build`
6. DNS: add `api` now. Change `@` and `www` only when the real site may replace the "opening soon" page.
7. Switch over: `docker network create exhibittix-gateways`, start the test site again in its folder with the command above plus `up -d`, then in the live folder `bash scripts/live/compose.sh up -d`. The test site is away for about a minute, until the live gateway has its certificates.
8. Backup: `bash scripts/live/backup.sh`, then every night by cron.

Back to only the test site: `bash scripts/live/compose.sh down` in the live folder (data stays), then start the test site with `-f docker-compose.staging.yml` alone.

`scripts/server-check/both-sites.sh` tries this on every change. It has not run on the real server yet.
