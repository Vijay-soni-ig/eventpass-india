# Production readiness report

Date: 2026-12-17. Honest assessment from what was actually run. **Verdict: not yet ready to call launch-ready**; nothing is deployed, and the items marked open need an owner decision or access this environment does not have.

| Area | Assessment | Evidence / gap |
|---|---|---|
| Functionality | PARTIAL PASS | 65 staff screens and 15 public screens render without errors on seed data; full create/edit/delete journeys per role not re-run in a browser in this audit; CI runs the browser E2E and linked-exhibition lifecycle |
| UI/UX | PARTIAL PASS | No overflow at 390px on 80 routes; tablet and visual review not done |
| Security | PARTIAL PASS | Two static reviews, 6 findings fixed with regression tests (including a P0 account takeover and a P0 data leak); no live penetration test |
| Database integrity | PASS (CI) | Migration upgrade path job green; new migration `20261231230000_event_online_join_url` must be applied on deploy |
| API reliability | PASS (CI) | Backend shards 1-4 green on every merged PR |
| Permissions | PARTIAL PASS | Route-family matrix exists in `docs/`; reviews found and fixed the leaks listed in the audit report |
| Performance | NOT TESTED | No production Core Web Vitals; verifier exists |
| Accessibility | PARTIAL PASS | Programmatic spot check only |
| Responsive design | PARTIAL PASS | Mobile overflow check only |
| SEO / AEO / GEO / AIO / SXO | PASS for what is buildable in code | See `SEO_IMPLEMENTATION_REPORT.md`; open: real 404 status, consent, content depth |
| Logging and monitoring | NOT VERIFIED | Runbooks in `docs/production-monitoring.md`; hosted monitoring not set up |
| Backup and recovery | NOT VERIFIED | `docs/production-backup-recovery.md` describes it; no restore drill done |
| Error handling | PASS (observed) | 404 page, access-denied page; no crashes found in the crawl |
| Operational readiness | BLOCKED | Hosted staging, monitoring, backup drill and live Razorpay are outside the repo or deferred by decision |

## Must happen before public launch

1. Apply migrations and deploy (deploy is on hold by the owner's decision).
2. Decide cookie consent for the Google tag.
3. Run `seo:verify:production` and a full manual journey on staging for each role.
4. Run a backup restore drill and set up monitoring/alerts.
5. Decide on a real 404 status strategy.
