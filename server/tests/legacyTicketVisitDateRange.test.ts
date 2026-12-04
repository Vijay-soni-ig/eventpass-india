import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { randomUUID } from "node:crypto";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer } from "./helpers/entitlementFixtures";
import { prisma } from "../src/lib/prisma";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
});

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

// Regression: the exhibition ticket checkout accepted any visit date, so a
// visitor could buy a ticket "for" a day months before or after the event.
// Event checkout already rejected this; the exhibition route now does too.
test("exhibition ticket booking rejects a visit date outside the event days", async () => {
  const { firstExhibitionId } = await bootstrapOrganizer(baseUrl, "visit-date", ts);
  const ticketType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: firstExhibitionId } });

  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `visit-date-${ts}` },
    body: JSON.stringify({ email: `visit-date-${ts}@example.com`, password: "TestPassword123!", fullName: "Visit Date", userType: "visitor" }),
  }).then((r) => r.json());

  const book = (visitDate: string) => fetch(`${baseUrl}/api/bookings/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${signup.token}`, "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ exhibitionId: firstExhibitionId, ticketTypeId: ticketType.id, quantity: 1, visitDate, attendeeName: "Visit Date", attendeeEmail: `visit-date-${ts}@example.com` }),
  });

  // The fixture exhibition runs from tomorrow to three days from now.
  for (const outside of [day(0), day(10)]) {
    const res = await book(outside);
    assert.equal(res.status, 400, `visit date ${outside} must be rejected`);
    assert.equal((await res.json()).code, "VISIT_DATE_OUT_OF_RANGE");
  }
  const inside = await book(day(2));
  assert.equal(inside.status, 201, await inside.text());
});
