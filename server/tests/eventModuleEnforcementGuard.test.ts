import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

/**
 * Guard against adding or editing an Event route without a server-side module check.
 * A module being hidden in the UI is not enough: direct API calls must be refused too.
 *
 * This is a static, file-level check. It proves each route file still contains a module gate
 * naming the module it is meant to enforce; it does NOT prove every handler in the file is gated
 * (the behavioural tests do that). Its main job is to fail when a NEW event route file appears
 * that nobody classified, or when an existing gate is removed.
 */
const routesDir = path.resolve(__dirname, "..", "src", "routes");
const read = (file: string) => fs.readFileSync(path.join(routesDir, file), "utf8").split("\r\n").join("\n");

/** Anything that reads or enforces module enablement. */
const GATE = /(moduleEnabled\(|moduleEnablements?|eventModuleEnablement|isEventModuleEnabled|assertEventModuleEnabled|MODULE_DISABLED|module_disabled)/;

/** Route file -> modules whose gate must appear in it. */
const ENFORCED: Record<string, string[]> = {
  "eventExhibitorParticipations.ts": ["EXHIBITORS"],
  "eventLeadCaptureContexts.ts": ["LEADS"],
  "eventLeads.ts": ["LEADS"],
  "eventParticipantActivity.ts": ["PARTICIPANTS"],
  "eventParticipantContacts.ts": ["PARTICIPANTS"],
  "eventParticipantDocuments.ts": ["PARTICIPANTS"],
  "eventParticipantMedia.ts": ["PARTICIPANTS"],
  "eventParticipants.ts": ["PARTICIPANTS"],
  "eventPartnerSpecialization.ts": ["PARTNERS"],
  "eventPartners.ts": ["PARTNERS"],
  "eventCheckoutQuestions.ts": ["TICKETING"],
  "eventPromoCodes.ts": ["TICKETING"],
  "eventSessions.ts": ["SESSIONS", "SPEAKERS"],
  "eventSpeakers.ts": ["SPEAKERS"],
  "eventSponsorPackages.ts": ["SPONSORS"],
  "eventSponsorProfile.ts": ["SPONSORS"],
  "eventSponsors.ts": ["SPONSORS"],
  "eventStaff.ts": ["PARTICIPANTS"],
  "eventStaffSpecialization.ts": ["PARTICIPANTS"],
  "eventTicketCheckIn.ts": ["CHECK_IN"],
  "eventTicketOrders.ts": ["TICKETING"],
  "eventTicketReservations.ts": ["TICKETING"],
  "eventTicketWaitlist.ts": ["TICKETING"],
  "eventSaleAlerts.ts": ["TICKETING"],
  "eventTickets.ts": ["TICKETING"],
  "eventVendorSpecialization.ts": ["VENDORS"],
  "eventVendors.ts": ["VENDORS"],
};

/** Route files that deliberately have no per-module gate, and why. */
const EXEMPT: Record<string, string> = {
  "events.ts": "Manages the module enablement rows themselves (enable/disable), so it cannot be gated by them.",
  "eventCategories.ts": "Platform-level category configuration (Super Admin), not scoped to one event.",
  "eventCategoryRead.ts": "Read-only platform category list, not scoped to one event.",
  "eventFormats.ts": "Platform-level format list (Super Admin) and its read-only copy for organizers, not scoped to one event.",
  "eventLanguages.ts": "Platform-level language list (Super Admin) and its read-only copy for organizers, not scoped to one event.",
  "eventInterests.ts": "A visitor's own \"I'm interested\" on a public event, not an organizer module.",
  "eventFeedback.ts": "An organizer reads and exports the ratings attendees gave their own event (event:view), and switches the after-event request on or off (event:update); every event with attendees can collect feedback, so it belongs to no module.",
  "eventFeedbackMine.ts": "A signed-in visitor rates an event they went to, on its page (own answer only); feedback is not a module, every event with attendees collects it unless the organizer switches it off.",
  "eventFeedbackReports.ts": "A signed-in visitor reports a comment shown on a public event page to the platform team; feedback is not a module, and the report only queues for moderation.",
  "eventMessages.ts": "An organizer notes to people who already hold a ticket or confirmed registration for their own event (needs event:update); it creates no module data.",
  "eventReports.ts": "A signed-in visitor reporting a public event to the platform admins; platform trust and safety, not an organizer module.",
  "eventSeries.ts": "Repeats an exhibition (core event setup, gated by exhibition:create and the plan limits), not an optional module.",
  "eventTicketsIssued.ts": "A visitor's own already-issued tickets (owner-scoped by user id). Must stay viewable if the organizer later disables ticketing.",
  "eventVenueAllocations.ts": "Venue is core event configuration, not an optional module. Gated by event:view / event:update permissions.",
};

const eventRouteFiles = fs
  .readdirSync(routesDir)
  .filter((f) => /^events?[A-Z.]/.test(f) && f.endsWith(".ts") && !f.endsWith(".test.ts"));

test("every event route file is classified as module-enforced or explicitly exempt", () => {
  const unclassified = eventRouteFiles.filter((f) => !(f in ENFORCED) && !(f in EXEMPT));
  assert.deepEqual(
    unclassified,
    [],
    `New event route file(s) without a module-enforcement decision: ${unclassified.join(", ")}. ` +
      "Add a server-side module check and list the file in ENFORCED, or add it to EXEMPT with a reason.",
  );
});

test("the classification lists do not name files that no longer exist", () => {
  const missing = [...Object.keys(ENFORCED), ...Object.keys(EXEMPT)].filter((f) => !eventRouteFiles.includes(f));
  assert.deepEqual(missing, []);
});

test("an exempt file is never also listed as enforced", () => {
  assert.deepEqual(Object.keys(EXEMPT).filter((f) => f in ENFORCED), []);
});

/**
 * Route files whose gate lives in a shared helper they import. The helper (path from src/) must
 * contain the gate, and the route must import it, so removing either still fails this guard.
 */
const DELEGATED_GATES: Record<string, string> = {
  "eventTicketReservations.ts": "lib/eventTicketHolds.ts",
  "eventTicketWaitlist.ts": "lib/ticketWaitlist.ts",
  "eventSaleAlerts.ts": "lib/saleAlerts.ts",
};

for (const [file, modules] of Object.entries(ENFORCED)) {
  test(`${file} enforces its module(s) on the server: ${modules.join(", ")}`, () => {
    const helper = DELEGATED_GATES[file];
    if (helper) {
      const importPath = "../" + helper.replace(/\.ts$/, "");
      assert.ok(read(file).includes(`from "${importPath}"`), `${file} no longer imports its module gate from ${helper}`);
    }
    const source = helper
      ? fs.readFileSync(path.resolve(routesDir, "..", helper), "utf8")
      : read(file);
    assert.match(source, GATE, `${file} no longer contains any module-enablement check`);
    for (const moduleName of modules) {
      assert.ok(
        new RegExp(`["']${moduleName}["']`).test(source),
        `${file} does not reference the ${moduleName} module in a gate`,
      );
    }
  });
}

test("every enforced module name is a real EventModule enum value", () => {
  const schema = fs.readFileSync(path.resolve(__dirname, "..", "prisma", "schema.prisma"), "utf8");
  const block = /enum EventModule \{([^}]*)\}/.exec(schema);
  assert.ok(block, "EventModule enum not found in schema.prisma");
  const values = new Set(block[1].split("\n").map((l) => l.trim().split(/\s/)[0]).filter(Boolean));
  for (const moduleName of new Set(Object.values(ENFORCED).flat())) {
    assert.ok(values.has(moduleName), `${moduleName} is not in the EventModule enum`);
  }
});

test("floorPlanLayout.ts gates every :exhibitionId route on the linked Event's FLOOR_PLAN module", () => {
  const source = read("floorPlanLayout.ts");
  assert.match(source, /router\.param\(\s*["']exhibitionId["']/, "the exhibitionId param gate was removed");
  assert.match(source, /isEventModuleEnabled\([^)]*["']FLOOR_PLAN["']/, "the gate no longer checks the FLOOR_PLAN module");
  const handlers = source.match(/^router\.(get|post|put|patch|delete)\(/gm) ?? [];
  const withoutParam = source.match(/^router\.(get|post|put|patch|delete)\(\s*["'](?!\/:exhibitionId)/gm) ?? [];
  assert.ok(handlers.length > 0);
  assert.deepEqual(withoutParam, [], "a floor-plan route without :exhibitionId would bypass the module gate");
});
