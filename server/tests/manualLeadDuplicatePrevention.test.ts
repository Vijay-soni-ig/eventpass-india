import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// Regression (BUG-02): manual lead capture had no duplicate prevention, so the same visitor email or phone,
// or concurrent identical requests, produced several leads for one exhibitor.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
});

async function signupExhibitor(label: string) {
  const res = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "manual-lead-dup-" + label },
    body: JSON.stringify({
      email: "manual-lead-dup-" + label + "-" + ts + "@example.com",
      password: "TestPassword123!",
      fullName: "Manual Lead " + label,
      userType: "exhibitor",
    }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  await fetch(baseUrl + "/api/onboarding", { headers: { Authorization: "Bearer " + body.token } });
  return { token: body.token as string, userId: body.user.id as string };
}

async function capture(token: string, participationId: string, body: Record<string, unknown>) {
  const res = await fetch(baseUrl + "/api/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ exhibitionExhibitorId: participationId, source: "manual", ...body }),
  });
  return res.status;
}

test("manual lead capture does not create duplicates for the same email or phone, per exhibitor", async () => {
  const owner = await signupExhibitor("a");
  const other = await signupExhibitor("b");
  const exhibitionRes = await fetch(baseUrl + "/api/exhibitions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner.token },
    body: JSON.stringify({ name: "Manual lead dup " + ts, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
  });
  const exhibitionBody = await exhibitionRes.json();
  assert.equal(exhibitionRes.status, 201, JSON.stringify(exhibitionBody));
  const exhibitionId = exhibitionBody.exhibition.id as string;

  const ownerBusiness = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });
  const otherBusiness = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: other.userId } });
  const ownerPart = await prisma.exhibitionExhibitor.create({ data: { exhibitionId, exhibitorBusinessId: ownerBusiness.id, status: "confirmed" } });
  const otherPart = await prisma.exhibitionExhibitor.create({ data: { exhibitionId, exhibitorBusinessId: otherBusiness.id, status: "confirmed" } });

  // First capture succeeds; the same email in different case is a duplicate.
  assert.equal(await capture(owner.token, ownerPart.id, { visitorName: "V One", visitorEmail: "dup.visitor@example.com" }), 201);
  assert.equal(await capture(owner.token, ownerPart.id, { visitorName: "V One", visitorEmail: "DUP.Visitor@example.com" }), 409);

  // Phone numbers match on digits only.
  assert.equal(await capture(owner.token, ownerPart.id, { visitorName: "V Two", visitorPhone: "+91 98765-43210" }), 201);
  assert.equal(await capture(owner.token, ownerPart.id, { visitorName: "V Two", visitorPhone: "+919876543210" }), 409);

  // A different visitor is still accepted.
  assert.equal(await capture(owner.token, ownerPart.id, { visitorName: "V Three", visitorEmail: "someone.else@example.com" }), 201);

  // Another exhibitor can still capture the same visitor (leads are per exhibitor).
  assert.equal(await capture(other.token, otherPart.id, { visitorName: "V One", visitorEmail: "dup.visitor@example.com" }), 201);

  // Concurrent identical requests create exactly one lead.
  const statuses = await Promise.all(
    Array.from({ length: 5 }, () => capture(owner.token, ownerPart.id, { visitorName: "V Race", visitorEmail: "race.visitor@example.com" })),
  );
  assert.equal(statuses.filter((status) => status === 201).length, 1, JSON.stringify(statuses));
  assert.equal(statuses.filter((status) => status === 409).length, 4, JSON.stringify(statuses));
  const raceCount = await prisma.lead.count({ where: { exhibitionExhibitorId: ownerPart.id, visitorEmail: "race.visitor@example.com" } });
  assert.equal(raceCount, 1);
});
