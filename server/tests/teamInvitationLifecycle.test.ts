import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { createInvitationToken, hashInvitationToken, invitationExpiresAt } from "../src/lib/teamInvitations";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const userIds: string[] = [];
const exhibitorBusinessIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  if (exhibitorBusinessIds.length) {
    await prisma.exhibitorMembership.deleteMany({ where: { exhibitorBusinessId: { in: exhibitorBusinessIds } } });
    await prisma.exhibitorBusiness.deleteMany({ where: { id: { in: exhibitorBusinessIds } } });
  }
  if (userIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await stop();
  await prisma.$disconnect();
});

async function createUser(label: string) {
  const email = `team-invitation-${label}-${ts}@example.com`;
  const response = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // Signup rate limiting is intentionally isolated per fixture in test mode.
      "X-Test-Rate-Limit-Key": `team-invitation-${label}-${ts}`,
    },
    body: JSON.stringify({
      email,
      password: "TestPassword123!",
      fullName: `Team Invitation ${label}`,
      userType: "visitor",
    }),
  });
  const payload = await response.json() as { token: string; user: { id: string; email: string } };
  assert.equal(response.status, 201, JSON.stringify(payload));
  assert.ok(payload.token);
  userIds.push(payload.user.id);
  return { ...payload, email };
}

async function createPendingInvitation(organizerId: string, invitedEmail: string, expiresAt = invitationExpiresAt()) {
  const token = createInvitationToken();
  const member = await prisma.organizerMembership.create({
    data: {
      organizerId,
      invitedEmail,
      userId: null,
      role: "scanner",
      status: "invited",
      invitationTokenHash: hashInvitationToken(token),
      invitationExpiresAt: expiresAt,
    },
  });
  return { token, member };
}

async function accept(token: string, authToken: string) {
  return fetch(`${baseUrl}/api/team-invitations/accept`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ token }),
  });
}

test("concurrent organizer invitations for the same email are serialized", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "duplicate-invite", ts + 1);
  organizerIds.push(owner.organizerId);
  const email = `duplicate-invite-${ts}@example.com`;
  const body = JSON.stringify({ invitedEmail: email, role: "scanner" });
  const send = () => fetch(`${baseUrl}/api/organizer-members/${owner.organizerId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
    body,
  });
  const responses = await Promise.all([send(), send()]);
  assert.deepEqual(responses.map((r) => r.status).sort((a, b) => a - b), [201, 409]);
  assert.equal(await prisma.organizerMembership.count({
    where: { organizerId: owner.organizerId, invitedEmail: email, status: { in: ["active", "invited"] } },
  }), 1);
});
test("concurrent exhibitor invitations for the same email are serialized", async () => {
  const owner = await createUser("duplicate-exhibitor-owner");
  const business = await prisma.exhibitorBusiness.create({
    data: { ownerId: owner.user.id, companyName: `Duplicate Invitation Business ${ts}` },
    select: { id: true },
  });
  exhibitorBusinessIds.push(business.id);
  await prisma.exhibitorMembership.create({
    data: { exhibitorBusinessId: business.id, userId: owner.user.id, invitedEmail: owner.email, role: "owner", status: "active" },
  });
  const email = `duplicate-exhibitor-invite-${ts}@example.com`;
  const body = JSON.stringify({ invitedEmail: email, role: "staff" });
  const send = () => fetch(`${baseUrl}/api/exhibitor-members/${business.id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
    body,
  });
  const responses = await Promise.all([send(), send()]);
  assert.deepEqual(responses.map((r) => r.status).sort((a, b) => a - b), [201, 409]);
  assert.equal(await prisma.exhibitorMembership.count({
    where: { exhibitorBusinessId: business.id, invitedEmail: email, status: { in: ["active", "invited"] } },
  }), 1);
});
test("team invitation tokens enforce email binding, expiry, and single-use consumption", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "invitation-lifecycle", ts);
  organizerIds.push(owner.organizerId);

  // Concurrent attempts must not both consume the same invitation.
  const recipient = await createUser("concurrent-recipient");
  const concurrentInvite = await createPendingInvitation(owner.organizerId, recipient.email);
  const concurrentResponses = await Promise.all([
    accept(concurrentInvite.token, recipient.token),
    accept(concurrentInvite.token, recipient.token),
  ]);
  assert.deepEqual(
    concurrentResponses.map((response) => response.status).sort((a, b) => a - b),
    [200, 400],
    "exactly one concurrent request should consume a single-use invitation",
  );
  const consumed = await prisma.organizerMembership.findUniqueOrThrow({ where: { id: concurrentInvite.member.id } });
  assert.equal(consumed.status, "active");
  assert.equal(consumed.userId, recipient.user.id);
  assert.equal(consumed.invitationTokenHash, null);
  assert.ok(consumed.invitationAcceptedAt);

  // A different account cannot accept the invitation, but the intended email can.
  const intended = await createUser("email-bound-recipient");
  const other = await createUser("wrong-email-recipient");
  const emailInvite = await createPendingInvitation(owner.organizerId, intended.email);
  const wrongEmailResponse = await accept(emailInvite.token, other.token);
  assert.equal(wrongEmailResponse.status, 400);
  const stillPending = await prisma.organizerMembership.findUniqueOrThrow({ where: { id: emailInvite.member.id } });
  assert.equal(stillPending.status, "invited");
  const intendedResponse = await accept(emailInvite.token, intended.token);
  assert.equal(intendedResponse.status, 200, await intendedResponse.text());

  // Expired invitations are rejected by both the preview and acceptance APIs.
  const expiredRecipient = await createUser("expired-recipient");
  const expiredInvite = await createPendingInvitation(
    owner.organizerId,
    expiredRecipient.email,
    new Date(Date.now() - 60_000),
  );
  const preview = await fetch(`${baseUrl}/api/team-invitations/${expiredInvite.token}`);
  assert.equal(preview.status, 410);
  const expiredAcceptance = await accept(expiredInvite.token, expiredRecipient.token);
  assert.equal(expiredAcceptance.status, 400);
  const expiredMembership = await prisma.organizerMembership.findUniqueOrThrow({ where: { id: expiredInvite.member.id } });
  assert.equal(expiredMembership.status, "invited");
  assert.equal(expiredMembership.userId, null);
});

test("suspended organizers and exhibitor businesses cannot activate team invitations", async () => {
  const organizerOwner = await bootstrapOrganizer(baseUrl, "suspended-invite", ts + 2);
  organizerIds.push(organizerOwner.organizerId);
  const organizerRecipient = await createUser("suspended-organizer-recipient");
  const organizerInvite = await createPendingInvitation(organizerOwner.organizerId, organizerRecipient.email);

  await prisma.organizer.update({
    where: { id: organizerOwner.organizerId },
    data: { suspended: true },
  });
  const blockedOrganizerAcceptance = await accept(organizerInvite.token, organizerRecipient.token);
  assert.equal(blockedOrganizerAcceptance.status, 400);
  const pendingOrganizerMembership = await prisma.organizerMembership.findUniqueOrThrow({
    where: { id: organizerInvite.member.id },
  });
  assert.equal(pendingOrganizerMembership.status, "invited");
  assert.equal(pendingOrganizerMembership.userId, null);

  await prisma.organizer.update({
    where: { id: organizerOwner.organizerId },
    data: { suspended: false },
  });
  const allowedOrganizerAcceptance = await accept(organizerInvite.token, organizerRecipient.token);
  assert.equal(allowedOrganizerAcceptance.status, 200, await allowedOrganizerAcceptance.text());

  const exhibitorOwner = await createUser("suspended-exhibitor-owner");
  const exhibitorRecipient = await createUser("suspended-exhibitor-recipient");
  const business = await prisma.exhibitorBusiness.create({
    data: { ownerId: exhibitorOwner.user.id, companyName: `Suspended Invitation Business ${ts}` },
    select: { id: true },
  });
  exhibitorBusinessIds.push(business.id);
  await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: exhibitorOwner.user.id,
      invitedEmail: exhibitorOwner.email,
      role: "owner",
      status: "active",
    },
  });
  const exhibitorToken = createInvitationToken();
  const exhibitorInvite = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      invitedEmail: exhibitorRecipient.email,
      userId: null,
      role: "staff",
      status: "invited",
      invitationTokenHash: hashInvitationToken(exhibitorToken),
      invitationExpiresAt: invitationExpiresAt(),
    },
  });

  await prisma.exhibitorBusiness.update({
    where: { id: business.id },
    data: { suspended: true },
  });
  const blockedExhibitorAcceptance = await accept(exhibitorToken, exhibitorRecipient.token);
  assert.equal(blockedExhibitorAcceptance.status, 400);
  const pendingExhibitorMembership = await prisma.exhibitorMembership.findUniqueOrThrow({
    where: { id: exhibitorInvite.id },
  });
  assert.equal(pendingExhibitorMembership.status, "invited");
  assert.equal(pendingExhibitorMembership.userId, null);

  await prisma.exhibitorBusiness.update({
    where: { id: business.id },
    data: { suspended: false },
  });
  const allowedExhibitorAcceptance = await accept(exhibitorToken, exhibitorRecipient.token);
  assert.equal(allowedExhibitorAcceptance.status, 200, await allowedExhibitorAcceptance.text());
});

test("ambiguous invitation email failure never deletes an already accepted membership", async () => {
  const originalFetch = globalThis.fetch;
  const previousApiKey = process.env.RESEND_API_KEY;
  const previousFrom = process.env.EMAIL_FROM;
  const previousNodeEnv = process.env.NODE_ENV;
  const recipientTokens = new Map<string, string>();

  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.EMAIL_FROM = "ExhibitTix Tests <tests@example.com>";

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== "https://api.resend.com/emails") return originalFetch(input, init);

    const emailRequest = JSON.parse(String(init?.body)) as { to: string[]; html: string };
    const recipientEmail = emailRequest.to[0].toLowerCase();
    const invitationLink = emailRequest.html.match(/href="([^"]+)"/)?.[1];
    assert.ok(invitationLink, "invitation email should contain an acceptance link");
    const redirect = new URL(invitationLink).searchParams.get("redirect");
    assert.ok(redirect, "invitation link should contain the redirect");
    const token = new URL(redirect, "http://localhost").searchParams.get("token");
    assert.ok(token, "invitation redirect should contain the token");
    const authToken = recipientTokens.get(recipientEmail);
    assert.ok(authToken, "recipient auth token should be registered for the invited email");

    // Simulate the recipient accepting an email that was delivered, while the
    // provider then returns an ambiguous failure to the invitation sender.
    const acceptance = await originalFetch(`${baseUrl}/api/team-invitations/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ token }),
    });
    assert.equal(acceptance.status, 200, await acceptance.text());

    return new Response(JSON.stringify({ message: "simulated ambiguous provider failure" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const organizerOwner = await bootstrapOrganizer(baseUrl, "delivery-failure-race", ts + 3);
    organizerIds.push(organizerOwner.organizerId);
    const organizerRecipient = await createUser("delivery-failure-organizer-recipient");
    recipientTokens.set(organizerRecipient.email.toLowerCase(), organizerRecipient.token);

    const organizerResponse = await fetch(`${baseUrl}/api/organizer-members/${organizerOwner.organizerId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerOwner.token}` },
      body: JSON.stringify({ invitedEmail: organizerRecipient.email, role: "scanner" }),
    });
    assert.equal(organizerResponse.status, 503);
    const organizerMembership = await prisma.organizerMembership.findFirstOrThrow({
      where: { organizerId: organizerOwner.organizerId, invitedEmail: organizerRecipient.email.toLowerCase() },
    });
    assert.equal(organizerMembership.status, "active");
    assert.equal(organizerMembership.userId, organizerRecipient.user.id);

    const exhibitorOwner = await createUser("delivery-failure-exhibitor-owner");
    const exhibitorRecipient = await createUser("delivery-failure-exhibitor-recipient");
    recipientTokens.set(exhibitorRecipient.email.toLowerCase(), exhibitorRecipient.token);
    const business = await prisma.exhibitorBusiness.create({
      data: { ownerId: exhibitorOwner.user.id, companyName: `Delivery Failure Business ${ts}` },
      select: { id: true },
    });
    exhibitorBusinessIds.push(business.id);
    await prisma.exhibitorMembership.create({
      data: {
        exhibitorBusinessId: business.id,
        userId: exhibitorOwner.user.id,
        invitedEmail: exhibitorOwner.email,
        role: "owner",
        status: "active",
      },
    });

    const exhibitorResponse = await fetch(`${baseUrl}/api/exhibitor-members/${business.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${exhibitorOwner.token}` },
      body: JSON.stringify({ invitedEmail: exhibitorRecipient.email, role: "staff" }),
    });
    assert.equal(exhibitorResponse.status, 503);
    const exhibitorMembership = await prisma.exhibitorMembership.findFirstOrThrow({
      where: { exhibitorBusinessId: business.id, invitedEmail: exhibitorRecipient.email.toLowerCase() },
    });
    assert.equal(exhibitorMembership.status, "active");
    assert.equal(exhibitorMembership.userId, exhibitorRecipient.user.id);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousApiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousApiKey;
    if (previousFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = previousFrom;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});


test("exhibitor owner can resend an expired invitation and old token is invalidated", async () => {
  const owner = await createUser("expired-resend-owner");
  const recipient = await createUser("expired-resend-recipient");
  const business = await prisma.exhibitorBusiness.create({
    data: { ownerId: owner.user.id, companyName: `Expired Resend Business ${ts}` },
    select: { id: true },
  });
  exhibitorBusinessIds.push(business.id);
  await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: owner.user.id,
      invitedEmail: owner.email,
      role: "owner",
      status: "active",
    },
  });

  const oldToken = createInvitationToken();
  const expiredMembership = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      invitedEmail: recipient.email.toLowerCase(),
      userId: null,
      role: "staff",
      status: "invited",
      invitationTokenHash: hashInvitationToken(oldToken),
      invitationExpiresAt: new Date(Date.now() - 60_000),
    },
  });

  const listedResponse = await fetch(`${baseUrl}/api/exhibitor-members/${business.id}`, {
    headers: { Authorization: `Bearer ${owner.token}` },
  });
  assert.equal(listedResponse.status, 200);
  const listed = await listedResponse.json() as { members: Array<{ id: string; invitationExpiresAt: string | null }> };
  const listedInvitation = listed.members.find((member) => member.id === expiredMembership.id);
  assert.ok(listedInvitation, "pending invitation should appear in the team list");
  assert.equal(listedInvitation.invitationExpiresAt?.toString(), expiredMembership.invitationExpiresAt?.toISOString());

  const originalFetch = globalThis.fetch;
  const previousApiKey = process.env.RESEND_API_KEY;
  const previousFrom = process.env.EMAIL_FROM;
  let capturedHtml = "";
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.EMAIL_FROM = "ExhibitTix Tests <tests@example.com>";

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== "https://api.resend.com/emails") return originalFetch(input, init);
    const payload = JSON.parse(String(init?.body)) as { html: string };
    capturedHtml = payload.html;
    return new Response(JSON.stringify({ id: "expired-invitation-resend-test" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const response = await fetch(`${baseUrl}/api/exhibitor-members/${business.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ invitedEmail: recipient.email, role: "admin" }),
    });
    assert.equal(response.status, 201, await response.text());

    const invitationLink = capturedHtml.match(/href="([^"]+)"/)?.[1];
    assert.ok(invitationLink, "resent invitation email should contain an acceptance link");
    const redirect = new URL(invitationLink).searchParams.get("redirect");
    assert.ok(redirect, "resent invitation link should contain an auth redirect");
    const newToken = new URL(redirect, "http://localhost").searchParams.get("token");
    assert.ok(newToken, "resent invitation redirect should contain the rotated token");

    const refreshed = await prisma.exhibitorMembership.findUniqueOrThrow({ where: { id: expiredMembership.id } });
    assert.equal(refreshed.status, "invited");
    assert.equal(refreshed.userId, null);
    assert.equal(refreshed.role, "admin");
    assert.notEqual(refreshed.invitationTokenHash, hashInvitationToken(oldToken));
    assert.ok(refreshed.invitationExpiresAt && refreshed.invitationExpiresAt > new Date());

    const oldTokenResponse = await accept(oldToken, recipient.token);
    assert.equal(oldTokenResponse.status, 400, "the previously expired token must remain unusable");
    const newTokenResponse = await accept(newToken, recipient.token);
    assert.equal(newTokenResponse.status, 200, await newTokenResponse.text());

    const accepted = await prisma.exhibitorMembership.findUniqueOrThrow({ where: { id: expiredMembership.id } });
    assert.equal(accepted.status, "active");
    assert.equal(accepted.userId, recipient.user.id);
    assert.equal(accepted.invitationTokenHash, null);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousApiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousApiKey;
    if (previousFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = previousFrom;
  }
});

test("exhibitor invitation email escapes business-controlled HTML content", async () => {
  const owner = await createUser("html-escape-owner");
  const recipient = await createUser("html-escape-recipient");
  const companyName = `Exhibitor <img src=x onerror=alert(1)> & "Partners"`;
  const business = await prisma.exhibitorBusiness.create({
    data: { ownerId: owner.user.id, companyName },
    select: { id: true },
  });
  exhibitorBusinessIds.push(business.id);
  await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: owner.user.id,
      invitedEmail: owner.email,
      role: "owner",
      status: "active",
    },
  });

  const originalFetch = globalThis.fetch;
  const previousApiKey = process.env.RESEND_API_KEY;
  const previousFrom = process.env.EMAIL_FROM;
  let capturedHtml = "";
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.EMAIL_FROM = "ExhibitTix Tests <tests@example.com>";

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== "https://api.resend.com/emails") return originalFetch(input, init);
    const payload = JSON.parse(String(init?.body)) as { html: string };
    capturedHtml = payload.html;
    return new Response(JSON.stringify({ id: "email-html-escape-test" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const response = await fetch(`${baseUrl}/api/exhibitor-members/${business.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ invitedEmail: recipient.email, role: "staff" }),
    });
    assert.equal(response.status, 201, await response.text());
    assert.match(capturedHtml, /Exhibitor &lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;Partners&quot;/);
    assert.doesNotMatch(capturedHtml, /<img src=x|<img[^>]*onerror/i);
    assert.match(capturedHtml, /<a href="https?:\/\//);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousApiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousApiKey;
    if (previousFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = previousFrom;
  }
});


test("concurrent exhibitor invitation acceptance is serialized against the business membership lifecycle", async () => {
  const owner = await createUser("concurrent-exhibitor-accept-owner");
  const recipient = await createUser("concurrent-exhibitor-accept-recipient");
  const business = await prisma.exhibitorBusiness.create({
    data: { ownerId: owner.user.id, companyName: `Concurrent Acceptance Business ${ts}` },
    select: { id: true },
  });
  exhibitorBusinessIds.push(business.id);
  await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: owner.user.id,
      invitedEmail: owner.email,
      role: "owner",
      status: "active",
    },
  });

  const token = createInvitationToken();
  const invitation = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      invitedEmail: recipient.email.toLowerCase(),
      userId: null,
      role: "staff",
      status: "invited",
      invitationTokenHash: hashInvitationToken(token),
      invitationExpiresAt: invitationExpiresAt(),
    },
  });

  const responses = await Promise.all([
    accept(token, recipient.token),
    accept(token, recipient.token),
  ]);
  assert.deepEqual(
    responses.map((response) => response.status).sort((a, b) => a - b),
    [200, 400],
    "only one concurrent exhibitor invitation acceptance may succeed",
  );

  const accepted = await prisma.exhibitorMembership.findUniqueOrThrow({ where: { id: invitation.id } });
  assert.equal(accepted.status, "active");
  assert.equal(accepted.userId, recipient.user.id);
  assert.equal(accepted.invitationTokenHash, null);
  assert.ok(accepted.invitationAcceptedAt);
});

test("exhibitor owner can resend a non-expired pending invitation and old link is invalidated", async () => {
  const owner = await createUser("pending-resend-owner");
  const recipient = await createUser("pending-resend-recipient");
  const business = await prisma.exhibitorBusiness.create({
    data: { ownerId: owner.user.id, companyName: "Pending Resend Business " + ts },
    select: { id: true },
  });
  exhibitorBusinessIds.push(business.id);
  await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: owner.user.id,
      invitedEmail: owner.email,
      role: "owner",
      status: "active",
    },
  });

  const oldToken = createInvitationToken();
  const pending = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      invitedEmail: recipient.email.toLowerCase(),
      userId: null,
      role: "staff",
      status: "invited",
      invitationTokenHash: hashInvitationToken(oldToken),
      invitationExpiresAt: invitationExpiresAt(),
    },
  });

  const originalFetch = globalThis.fetch;
  const previousApiKey = process.env.RESEND_API_KEY;
  const previousFrom = process.env.EMAIL_FROM;
  let capturedHtml = "";
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.EMAIL_FROM = "ExhibitTix Tests <tests@example.com>";

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== "https://api.resend.com/emails") return originalFetch(input, init);
    const payload = JSON.parse(String(init?.body)) as { to: string[]; html: string };
    assert.equal(payload.to[0].toLowerCase(), recipient.email.toLowerCase());
    capturedHtml = payload.html;
    return new Response(JSON.stringify({ id: "pending-invitation-resend-test" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const response = await originalFetch(baseUrl + "/api/exhibitor-members/" + business.id + "/member/" + pending.id + "/resend", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner.token },
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 200);
    const payload = await response.json() as { member: { id: string; status: string; invitationExpiresAt: string } };
    assert.equal(payload.member.id, pending.id);
    assert.equal(payload.member.status, "invited");

    const invitationLink = capturedHtml.match(/href="([^"]+)"/)?.[1];
    assert.ok(invitationLink, "resent email must contain an acceptance link");
    const redirect = new URL(invitationLink).searchParams.get("redirect");
    assert.ok(redirect);
    const newToken = new URL(redirect, "http://localhost").searchParams.get("token");
    assert.ok(newToken);
    assert.notEqual(newToken, oldToken);

    const refreshed = await prisma.exhibitorMembership.findUniqueOrThrow({ where: { id: pending.id } });
    assert.equal(refreshed.status, "invited");
    assert.equal(refreshed.invitationTokenHash, hashInvitationToken(newToken));
    assert.notEqual(refreshed.invitationTokenHash, hashInvitationToken(oldToken));
    assert.ok(refreshed.invitationExpiresAt && refreshed.invitationExpiresAt > new Date());

    const oldTokenResponse = await accept(oldToken, recipient.token);
    assert.equal(oldTokenResponse.status, 400, "the previous invitation link must no longer be usable");
    const acceptedResponse = await accept(newToken, recipient.token);
    assert.equal(acceptedResponse.status, 200, await acceptedResponse.text());

    const accepted = await prisma.exhibitorMembership.findUniqueOrThrow({ where: { id: pending.id } });
    assert.equal(accepted.status, "active");
    assert.equal(accepted.userId, recipient.user.id);
    assert.equal(accepted.invitationTokenHash, null);

    const resendAfterAcceptance = await originalFetch(baseUrl + "/api/exhibitor-members/" + business.id + "/member/" + pending.id + "/resend", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner.token },
      body: JSON.stringify({}),
    });
    assert.equal(resendAfterAcceptance.status, 404, "active memberships cannot be resent as invitations");
  } finally {
    globalThis.fetch = originalFetch;
    if (previousApiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousApiKey;
    if (previousFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = previousFrom;
  }
});
test("invitation acceptance rejects pending memberships already assigned to another user", async () => {
  const organizerOwner = await bootstrapOrganizer(baseUrl, "preassigned-invitation", ts + 20);
  organizerIds.push(organizerOwner.organizerId);
  const organizerRecipient = await createUser("preassigned-organizer-recipient");
  const organizerAssignedUser = await createUser("preassigned-organizer-user");
  const organizerToken = createInvitationToken();
  const organizerPending = await prisma.organizerMembership.create({
    data: {
      organizerId: organizerOwner.organizerId,
      invitedEmail: organizerRecipient.email,
      userId: organizerAssignedUser.user.id,
      role: "scanner",
      status: "invited",
      invitationTokenHash: hashInvitationToken(organizerToken),
      invitationExpiresAt: invitationExpiresAt(),
    },
  });

  const organizerResponse = await accept(organizerToken, organizerRecipient.token);
  assert.equal(organizerResponse.status, 400);
  const organizerAfter = await prisma.organizerMembership.findUniqueOrThrow({ where: { id: organizerPending.id } });
  assert.equal(organizerAfter.status, "invited");
  assert.equal(organizerAfter.userId, organizerAssignedUser.user.id);
  assert.equal(organizerAfter.invitationTokenHash, hashInvitationToken(organizerToken));

  const exhibitorOwner = await createUser("preassigned-exhibitor-owner");
  const exhibitorRecipient = await createUser("preassigned-exhibitor-recipient");
  const exhibitorAssignedUser = await createUser("preassigned-exhibitor-user");
  const business = await prisma.exhibitorBusiness.create({
    data: { ownerId: exhibitorOwner.user.id, companyName: "Preassigned Invitation Business " + ts },
    select: { id: true },
  });
  exhibitorBusinessIds.push(business.id);
  await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: exhibitorOwner.user.id,
      invitedEmail: exhibitorOwner.email,
      role: "owner",
      status: "active",
    },
  });
  const exhibitorToken = createInvitationToken();
  const exhibitorPending = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      invitedEmail: exhibitorRecipient.email,
      userId: exhibitorAssignedUser.user.id,
      role: "staff",
      status: "invited",
      invitationTokenHash: hashInvitationToken(exhibitorToken),
      invitationExpiresAt: invitationExpiresAt(),
    },
  });

  const exhibitorResponse = await accept(exhibitorToken, exhibitorRecipient.token);
  assert.equal(exhibitorResponse.status, 400);
  const exhibitorAfter = await prisma.exhibitorMembership.findUniqueOrThrow({ where: { id: exhibitorPending.id } });
  assert.equal(exhibitorAfter.status, "invited");
  assert.equal(exhibitorAfter.userId, exhibitorAssignedUser.user.id);
  assert.equal(exhibitorAfter.invitationTokenHash, hashInvitationToken(exhibitorToken));
});

test("a person already in the team is not invited again, and an old link says so in plain words", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "already-in-team", ts + 7);
  organizerIds.push(owner.organizerId);
  const { user } = await prisma.organizerMembership.findFirstOrThrow({ where: { organizerId: owner.organizerId, role: "owner" }, select: { user: { select: { id: true, email: true } } } });
  // The owner has an account in the team, but was never invited by email.
  await prisma.organizerMembership.updateMany({ where: { organizerId: owner.organizerId, role: "owner" }, data: { invitedEmail: null } });

  const invite = await fetch(`${baseUrl}/api/organizer-members/${owner.organizerId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({ invitedEmail: user!.email, role: "scanner" }),
  });
  assert.equal(invite.status, 409);

  const { token } = await createPendingInvitation(owner.organizerId, user!.email);
  const response = await accept(token, owner.token);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "You are already in this team, so there is nothing to accept" });
  assert.equal((await prisma.organizerMembership.findFirstOrThrow({ where: { organizerId: owner.organizerId, userId: user!.id } })).role, "owner");
});
