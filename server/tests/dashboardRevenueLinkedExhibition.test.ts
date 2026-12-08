import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";

// Regression: the organizer dashboard "Gross revenue" KPI ignored stall revenue for exhibitions that are
// linked to an Event (every exhibition today), so it showed far less than the real money collected.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  if (organizerIds.length) {
    await prisma.dashboard.deleteMany({ where: { ownerType: "ORGANIZER", ownerId: { in: organizerIds } } });
  }
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("gross revenue includes stall bookings of an Event-linked exhibition and keeps refunded amounts", async () => {
  const org = await bootstrapOrganizer(baseUrl, "dashrev", ts);
  organizerIds.push(org.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId, "the exhibition must be linked to an Event for this regression");

  const stallA = await createStall(baseUrl, org.token, org.firstExhibitionId, 10000);
  const stallB = await createStall(baseUrl, org.token, org.firstExhibitionId, 2000);
  assert.equal(stallA.status, 201);
  assert.equal(stallB.status, 201);
  await prisma.stallBooking.create({
    data: { stallId: stallA.body.stall.id, exhibitionId: org.firstExhibitionId, amountPaid: 10000, paymentStatus: "paid" },
  });
  await prisma.stallBooking.create({
    data: { stallId: stallB.body.stall.id, exhibitionId: org.firstExhibitionId, amountPaid: 2000, paymentStatus: "refunded" },
  });
  // Not collected, must not count.
  await prisma.stallBooking.create({
    data: { stallId: stallB.body.stall.id, exhibitionId: org.firstExhibitionId, amountPaid: 999, paymentStatus: "created" },
  });

  const created = await fetch(`${baseUrl}/api/dashboards`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${org.token}` },
    body: JSON.stringify({
      ownerType: "ORGANIZER",
      ownerId: org.organizerId,
      name: "Revenue regression",
      widgets: [{ widgetType: "ORGANIZER_REVENUE_KPI", x: 0, y: 0 }],
    }),
  }).then((r) => r.json());
  assert.ok(created.dashboard?.id, JSON.stringify(created));

  const data = await fetch(`${baseUrl}/api/dashboards/${created.dashboard.id}/data`, {
    headers: { Authorization: `Bearer ${org.token}` },
  }).then((r) => r.json());
  const widget = data.widgets.find((w: { widgetId: string }) => w.widgetId === "ORGANIZER_REVENUE_KPI");
  assert.ok(widget, JSON.stringify(data));
  assert.equal(widget.metrics.ORGANIZER_REVENUE_GROSS.value, 12000);

  // Filtering to the linked Event keeps the same stall revenue.
  const filtered = await fetch(`${baseUrl}/api/dashboards/${created.dashboard.id}/data?eventId=${exhibition.eventId}`, {
    headers: { Authorization: `Bearer ${org.token}` },
  }).then((r) => r.json());
  const filteredWidget = filtered.widgets.find((w: { widgetId: string }) => w.widgetId === "ORGANIZER_REVENUE_KPI");
  assert.equal(filteredWidget?.metrics.ORGANIZER_REVENUE_GROSS.value, 12000, JSON.stringify(filtered));
});
