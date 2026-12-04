import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
});

async function signup(label: string, userType: "organizer" | "exhibitor") {
  const response = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "stall-buyer-" + label },
    body: JSON.stringify({ email: `stall-buyer-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: "Stall buyer " + label, userType }),
  });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  return { token: body.token as string, userId: body.user.id as string };
}

// Regression: a stall sold through an exhibitor participation showed "—" as
// the buyer on the organizer's Stalls screen, because only the older
// direct-booking flow fills Stall.buyerName.
test("organizer stall list names the exhibitor business that booked a stall", async () => {
  const organizer = await signup("organizer", "organizer");
  const exhibitor = await signup("exhibitor", "exhibitor");
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.userId, status: "active" } });
  const exhibition = await prisma.exhibition.create({
    data: { ownerId: organizer.userId, organizerId: membership.organizerId, name: "Buyer name expo " + ts, status: "live", visibility: "public" },
  });
  const business = await prisma.exhibitorBusiness.create({ data: { ownerId: exhibitor.userId, companyName: "Buyer Name Robotics " + ts } });
  const participation = await prisma.exhibitionExhibitor.create({
    data: { exhibitionId: exhibition.id, exhibitorBusinessId: business.id, status: "confirmed" },
  });
  await prisma.stall.createMany({
    data: [
      { exhibitionId: exhibition.id, code: "B-01", stallType: "standard", size: "3x3m", price: 1000, status: "sold", exhibitionExhibitorId: participation.id },
      { exhibitionId: exhibition.id, code: "B-02", stallType: "standard", size: "3x3m", price: 1000, status: "sold", buyerName: "Walk-in buyer" },
      { exhibitionId: exhibition.id, code: "B-03", stallType: "standard", size: "3x3m", price: 1000, status: "available" },
    ],
  });

  const response = await fetch(baseUrl + "/api/exhibitions", { headers: { Authorization: "Bearer " + organizer.token } });
  assert.equal(response.status, 200);
  const body = (await response.json()) as { exhibitions: Array<{ id: string; stalls: Array<Record<string, unknown>> }> };
  const stalls = body.exhibitions.find((item) => item.id === exhibition.id)?.stalls ?? [];
  const byCode = new Map(stalls.map((stall) => [stall.code, stall]));
  assert.equal(byCode.get("B-01")?.buyerName, "Buyer Name Robotics " + ts);
  assert.equal(byCode.get("B-02")?.buyerName, "Walk-in buyer", "an explicit buyer name is kept");
  assert.equal(byCode.get("B-03")?.buyerName, null);
  assert.equal(byCode.get("B-01")?.exhibitionExhibitor, undefined, "the nested relation is not sent");
});
