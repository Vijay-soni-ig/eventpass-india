# Server start-up check

Runs on every pull request (`.github/workflows/server-start.yml`), once for the test site setup
(`docker-compose.staging.yml`) and once for the single-server production setup (`docker-compose.production.yml` with
`docker-compose.vps.yml`). It builds the images, starts everything the way `docs/ops` describes, and uses it.

| File | What it does |
|---|---|
| `make-env.mjs` | Fills in the example settings file with random secrets and addresses that exist only on that machine |
| `compose.extra.yml` | Adds a storage bucket, and cuts the way to the email service |
| `started-server.spec.ts` | In a browser: pages, security rules, payment window, camera, uploads, virus scan |
| `../../e2e/full-journey.spec.ts` | The whole journey: organizer, visitor, exhibitor, door |
| `both-sites.sh`, `compose.stub.yml` | The live site and the test site on one server: every address reaches the right site, and neither reaches the other's containers |
| `live-settings.sh` | `scripts/live/settings.sh` fills in the settings, refuses test keys, keeps what is there and prints no secret |
| `auto-update.sh` | `scripts/staging/auto-update.sh` updates the test site once per merged change and leaves it alone when a build fails |
| `check.sh` | Without a browser: HTTPS, headers, sitemap, previews, worker, first Super Admin, backup and restore, restart |

Not covered, because it needs real accounts or a real server: DNS and public certificates, Razorpay, email that arrives,
the bucket you choose, and phones.
