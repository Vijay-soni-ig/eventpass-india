# ExhibitTix Project State

**Snapshot date:** 2026-12-01 (see "Update 2026-12-01" below; the tree-SHA line is the original 2026-11-22 snapshot)  
**Repository:** `Vijay-soni-ig/eventpass-india`  
**Snapshot source:** GitHub repository tree read on 2026-11-22 (tree SHA: `eaf0ce04829f2c7e0ff06607a1ced0619ae33225`). This is not a full current CI, production, or deployment audit.

## Product
ExhibitTix is an exhibition/event operations platform for Super Admin, Organizers, Exhibitors, and Visitors. Core lifecycle: event setup → venue/hall/stall inventory → exhibitor application/booking/payment → visitor registration/ticket purchase/payment → QR check-in → lead capture/follow-up → analytics/refunds/reconciliation.

## Architecture (repository-documented)
- Frontend: React, TypeScript, Vite, React Router, TanStack Query, Tailwind/shadcn.
- Backend: Node.js, Express, TypeScript, Prisma, PostgreSQL-compatible database.
- Infrastructure/config: Docker, Nginx, GitHub Actions.
- Core requirements: server-side RBAC/tenant boundaries, transaction-safe booking/capacity, verified payments/webhooks/idempotency, auditability.

## Existing documentation that must be reused
The repository already has substantial phase reports, production-readiness documentation, feature inventory, security matrices, test checklists, and a documentation index. Avoid creating duplicate “master” documents. Use and update the relevant existing document where appropriate.
- `docs/EXHIBITTIX_DOCUMENTATION_INDEX.md`
- `docs/EXHIBITTIX_MASTER_FEATURE_INVENTORY.md`
- `docs/PRODUCTION_READINESS_CURRENT_STATE.md`
- `docs/PRODUCTION_READINESS_GATE_TRACKER.md`
- `docs/INTEGRATION_TEST_CHECKLIST.md`
- `docs/PHASE_21E_CROSS_PERSONA_INTEGRATION_AUDIT_REPORT.md`
- Relevant security and workflow phase reports in `docs/`

## Update 2026-11-27
- `main` at `25ae04b`. Merged since the 2026-11-22 snapshot: Event-native exhibitor participation and lead capture (#980-#982), standalone Event lifecycle browser test (#986), Event ticket lifecycle/inventory/checkout work for linked Exhibitions behind flags (#987-#1005), and a series of organizer-membership authorization serialization fixes (#1000-#1002, #1006, #1007). See `TASK_TRACKER.md` for details and open issues.
- Not yet verified: any hosted staging/production environment, live Razorpay, monitoring, backup/restore, rollback. Readiness verdict unchanged: NO-GO.

## Update 2026-11-28
- `main` includes #1027 (A1: Event organizer routes serialized with organizer-membership changes; route-family matrix has no "Review required" row, every family PARTIAL), #1028 (legacy bookings stay readable/check-in compatible with cutover flags on) and #1029 (legacy purchase API refuses new purchases with 409 once linked checkout is cut over). Each passed all 9 exact-head checks, and CI plus Browser E2E completed success on their merge commits on `main` (`99bf742e`, `a239aa2c`, `e10c8af1`). #1030/#1031 followed (docs; remaining A1 route-family tests). See `TASK_TRACKER.md`.
- Still not verified: any hosted staging/production environment, live Razorpay, monitoring, backup/restore, rollback; cutover flags are off everywhere. Readiness verdict unchanged: NO-GO.

## Update 2026-12-01
- `main` is `f8034e6` (#1069). No open PRs. Open issues: #925 (P0), #926, #930, #931, #461, #27. All 45 commits since 2026-11-28 have CI and Browser E2E runs concluding success on `main` (run conclusions only; migration-upgrade and Dependency Audit on `main` not checked).
- Landed since 2026-11-28: webhook event IDs bound to financial payloads (#1051), document-download rate limiting (#1036), organizer gallery tenant scoping (#1048), Razorpay in-widget retry disabled (#1069, CI only), exhibitor mobile booking journey with KYC gate (#1052), Event module enforcement on floor-plan/hall APIs (#1068) and a route-level guard test (#1067), mobile UI hardening, and floor-plan drawing/PDF/SVG/DXF/raster import (#1053-#1066, browser-side; Phase 4 not started).
- Still not verified: any hosted staging/production environment, live Razorpay, monitoring (workflow reports NOT CONFIGURED), backup/restore, rollback; cutover flags are off everywhere; #925 has no deployed reproduction. Readiness verdict unchanged: **NO-GO**. Details and next action in `TASK_TRACKER.md`.

## Evidence-backed notes from inspected documentation
- Phase 21E report records a passing continuous cross-persona lifecycle integration run, 126 tests reported passing at that phase, and one lead-analytics cache invalidation gap fixed.
- The Phase 21E report also records verification gaps: live interactive lead-capture click-through was not completed, some security/RBAC/idempotency matrices were not re-executed in that phase, and mobile audit was out of scope.
- Production readiness documents describe external gates such as real staging/production infrastructure, secrets, TLS/DNS, payment provider configuration, storage, monitoring/alerting, and backup/restore drills. Their dated claims need fresh verification before being treated as current.
- The current source tree includes the existing production-readiness and documentation files. This snapshot did **not** run application tests, CI, Browser E2E, production checks, or inspect every source file.

## Rules for maintaining this state
- Keep this file short and current. Add only verified facts and meaningful state changes.
- Every status should include evidence/date where practical.
- For PR/CI status, record exact PR head SHA and check names/results.
- For production/deployment status, use environment evidence—not repository files alone.
- When unsure, label `UNKNOWN`, `NOT VERIFIED`, or `STALE`.
