import assert from "node:assert/strict";
import test from "node:test";
import { assertTicketTypeSellable, type TicketTypeForHold } from "../src/lib/eventTicketHolds";

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

function exhibitionTicket(start: string, end: string): TicketTypeForHold {
  return {
    id: "t", status: "ACTIVE", allDays: false, maxPerOrder: 10, saleStartsAt: null, saleEndsAt: null,
    legacyTicketTypeId: "l", legacyTicketType: { exhibitionId: "x" },
    event: {
      id: "e", eventType: "EXHIBITION", status: "PUBLISHED", visibility: "public", archivedAt: null,
      startDate: day(start), endDate: day(end), timezone: "Asia/Kolkata",
      exhibition: { id: "x", eventId: "e", status: "live", visibility: "public" }, moduleEnablements: [{ id: "m" }],
    },
  } as unknown as TicketTypeForHold;
}

const sell = (ticket: TicketTypeForHold, visitDate: string, now: string) => () => assertTicketTypeSellable(ticket, { quantity: 1, visitDate }, new Date(now));

test("a ticket is not sold for a day that is over in India, also while the UTC day is still running", () => {
  const ticket = exhibitionTicket("2026-12-31", "2027-01-02");
  assert.doesNotThrow(sell(ticket, "2026-12-31", "2026-12-31T18:29:00Z")); // 11:59 pm on 31 December
  assert.throws(sell(ticket, "2026-12-31", "2026-12-31T18:31:00Z"), /VISIT_DATE_OUT_OF_RANGE/); // 12:01 am on 1 January
  assert.doesNotThrow(sell(ticket, "2027-01-01", "2026-12-31T18:31:00Z"));
});

test("sales stop at midnight in India after the last day", () => {
  const ticket = exhibitionTicket("2026-12-30", "2026-12-31");
  assert.doesNotThrow(sell(ticket, "2026-12-31", "2026-12-31T18:29:00Z"));
  assert.throws(sell(ticket, "2026-12-31", "2026-12-31T18:31:00Z"), /EVENT_ENDED/);
});
