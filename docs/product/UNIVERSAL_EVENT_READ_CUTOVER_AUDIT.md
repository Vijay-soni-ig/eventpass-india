# Universal Event Read-Cutover Audit (2026-12-02)

Scope: every `prisma.exhibition` / `tx.exhibition` read in `server/src` (55 call sites in 15 files) plus the frontend hooks that call exhibition endpoints.
Method: read the call sites on current `main` (not historical reports) and classify by surrounding logic. The `A` rows in `analyticsService`, `dashboardDataService` and `platform` were classified from their `eventId: null` scoping and code comments; they were not re-proved with data reconciliation in this pass.

Classes: **A** Event-canonical (reads Event, or reads Exhibition only for legacy rows with `eventId: null`), **B** Exhibition-module compatibility (legitimately Exhibition-specific), **C** migration-required.

## Result

The read cutover is substantially complete. Only one C item with a real business impact was found and fixed (PR #1086).

| File | Sites | Class | Notes |
|---|---|---|---|
| `lib/analyticsService.ts` | 98-126, 750-756, 897 | A | Platform and organizer KPIs count `exhibition` only with `eventId: null` (legacy unlinked) and take linked data from `Event`, so nothing is double counted. Line 756 counts exhibitions created in a window: a B module KPI. |
| `lib/dashboardDataService.ts` | 164, 190, 211 | A | Legacy exhibitions are scoped with `eventId: null`. |
| `routes/public.ts` | 317, 374 | A | Linked Event is authoritative; legacy `exhibition` read is only the unlinked fallback (comment in code, behaviour verified). |
| `lib/eventBackfill.ts`, `lib/eventMapping.ts` | all | B | Migration and dual-write code; must keep reading Exhibition until legacy removal. |
| `routes/exhibitions.ts` | 142-728 | B | Exhibition CRUD (stalls, ticket types, duplicate, cover, floor-plan upload). Operational record for the Exhibition module. |
| `routes/floorPlanLayout.ts`, `lib/lockedExhibitionAccess.ts` | all | B | Floor plan and advisory-lock concurrency are Exhibition-specific; do not migrate. |
| `routes/exhibitorParticipations.ts`, `routes/exhibitionContent.ts`, `lib/linkedExhibitionCheckout.ts`, `routes/savedExhibitions.ts` | all | B | Exhibition participation, content, checkout of linked exhibitions, saved list. |
| `routes/organizerAnalytics.ts` | 54 | B | Per-exhibition analytics route. |
| `routes/platform.ts` | 331, 412, 969 | B/A | Admin organizer detail: exhibition list includes the linked `event` for canonical fields; the "active" count already reads `Event`. |
| `lib/entitlementService.ts` | 159-176, 372-373 | **C (fixed)** | Plan limit counted only Exhibition rows. `POST /api/events` had no entitlement check, so non-exhibition events could exceed `plan.eventLimit` without bound. Fixed in #1086 with `assertCanCreateStandaloneEvent`. |

Frontend hooks: `useExhibitions`, `useExhibitionContent`, `useFloorPlanLayout`, `useExhibitionAddOns`, `useExhibitionExhibitors`, `usePublicExhibitions` call Exhibition-module endpoints (class B). Universal Event screens use `useEvents`, `useEventParticipants`, `useEventExhibitorParticipations` (class A). `src/lib/discovery.ts` derives cities and categories from exhibition lists for the legacy listing page (class B; the Events discovery page uses `/api/public/events`).

## Open policy question (not decided here)

Starter + trialing organizers are not capped on standalone events: the free-trial slot is defined as the free first exhibition. If the trial should also cap standalone events, `assertCanCreateStandaloneEvent` is the single place to change, but many existing tests create standalone events on trial organizers and would need an upgraded subscription fixture.

## Remaining gaps to track

- Plan usage UI labels the combined count "exhibition" (resource key kept for compatibility); the label now reads "Active events" (resource key unchanged for compatibility).
- `entitlementService` `exhibitorLimit`, `visitorLimit`, `stallLimit` still count Exhibition-owned rows only; standalone events cannot host stalls and use `EventParticipant` / `EventTicket`, which are not limited by plan today. Participant and ticket-order limits for Universal Events are deliberately not added now (new scope, P2).
- No dedicated analytics test suite reconciles legacy vs linked counts beyond `eventAnalyticsReconciliation` and `exhibitionAnalyticsReconciliation`; keep those green when touching `analyticsService.ts`.
