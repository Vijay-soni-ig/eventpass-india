import { test, expect, type APIRequestContext } from "@playwright/test";
import { markExhibitorKycVerified } from "./helpers/kyc";

const ORGANIZER_EMAIL = `e2e-critical-organizer-${Date.now()}@example.com`;
const PASSWORD = "DevPassword123!";
const EXHIBITOR_EMAIL = `e2e-critical-exhibitor-${Date.now()}@example.com`;
const VISITOR_EMAIL = `e2e-critical-visitor-${Date.now()}@example.com`;

type Auth = { token: string; user: { id: string } };

async function signup(request: APIRequestContext, email: string, userType: "exhibitor" | "visitor"): Promise<Auth> {
  const response = await request.post("/api/auth/signup", {
    data: { acceptedTerms: true,
      email,
      password: PASSWORD,
      fullName: userType === "exhibitor" ? "E2E Critical Exhibitor" : "E2E Critical Visitor",
      userType,
    },
  });
  expect(response.status(), `signup failed: ${await response.text()}`).toBe(201);
  return response.json();
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

test.describe("P0 critical business lifecycle", () => {
  test("Organizer → Exhibitor → Stall → Payment → Visitor → Ticket → QR → Check-in → Lead → Analytics", async ({ request }) => {
    test.setTimeout(120_000);

    // 1. Create and publish a fresh Exhibition. The API atomically creates
    // the canonical Event and mirrors the Exhibition's live status to PUBLISHED.
    const organizer = await signup(request, ORGANIZER_EMAIL, "exhibitor");
    const exhibitionCreateResponse = await request.post("/api/exhibitions", {
      headers: { ...auth(organizer.token), "Content-Type": "application/json" },
      data: {
        name: `E2E Critical Exhibition ${Date.now()}`,
        status: "live",
        visibility: "public",
        venue: "E2E Critical Venue",
        city: "Ahmedabad",
        startDate: "2027-06-01",
        endDate: "2027-06-02",
        ticketTypes: [],
        stalls: [],
      },
    });
    expect(exhibitionCreateResponse.status(), `Exhibition creation/publishing failed: ${await exhibitionCreateResponse.text()}`).toBe(201);
    const exhibition = (await exhibitionCreateResponse.json()).exhibition as {
      id: string;
      event?: { id: string };
    };
    expect(exhibition.id).toBeTruthy();
    expect(exhibition.event?.id, "new Exhibition must have a linked canonical Event").toBeTruthy();
    const exhibitionId = exhibition.id;
    const eventId = exhibition.event!.id;

    // 2. Create stall inventory through the organizer API.
    const stallCreateResponse = await request.post(`/api/exhibitions/${exhibitionId}/stalls`, {
      headers: { ...auth(organizer.token), "Content-Type": "application/json" },
      data: { code: `A9-${Date.now()}`, stallType: "standard", size: "3m x 3m", price: 4000 },
    });
    expect(stallCreateResponse.status(), `stall creation failed: ${await stallCreateResponse.text()}`).toBe(201);
    const stall = (await stallCreateResponse.json()).stall;
    expect(stall.status).toBe("available");

    // 3. Create a purchasable ticket type from the same Exhibition.
    const ticketCreateResponse = await request.post(`/api/exhibitions/${exhibitionId}/tickets`, {
      headers: { ...auth(organizer.token), "Content-Type": "application/json" },
      data: {
        name: `E2E Critical Paid Ticket ${Date.now()}`,
        price: 499,
        quantity: 10,
        taxPercent: 0,
        visible: true,
      },
    });
    expect(ticketCreateResponse.status(), `paid ticket fixture creation failed: ${await ticketCreateResponse.text()}`).toBe(201);
    const ticketType = (await ticketCreateResponse.json()).ticket;
    expect(Number(ticketType.price)).toBe(499);

    // The linked canonical Event must expose the Exhibition ticket type publicly,
    // proving the live Exhibition's paired Event is publish-ready in this flow.
    const publicTicketsResponse = await request.get(`/api/public/events/${eventId}/tickets`);
    expect(publicTicketsResponse.ok(), `public linked Event ticket lookup failed: ${await publicTicketsResponse.text()}`).toBeTruthy();
    const publicTicketsPayload = await publicTicketsResponse.json();
    expect(publicTicketsPayload.ticketTypes.some((item: { id: string }) => item.id === ticketType.id)).toBe(true);

    // 4. Exhibitor signup/application.
    const exhibitor = await signup(request, EXHIBITOR_EMAIL, "exhibitor");
    const applyResponse = await request.post("/api/exhibitor/participations", {
      headers: auth(exhibitor.token),
      data: { exhibitionId },
    });
    expect(applyResponse.status(), `exhibitor application failed: ${await applyResponse.text()}`).toBe(201);
    const participation = (await applyResponse.json()).participation;
    await markExhibitorKycVerified(EXHIBITOR_EMAIL);

    // 5. Organizer approves the exhibitor.
    const approveResponse = await request.patch(
      `/api/exhibitions/${exhibitionId}/exhibitors/${participation.id}`,
      {
        headers: { ...auth(organizer.token), "Content-Type": "application/json" },
        data: { status: "approved" },
      },
    );
    expect(approveResponse.ok(), `exhibitor approval failed: ${await approveResponse.text()}`).toBeTruthy();

    // 6. Exhibitor selects/reserves a stall.
    const reserveStallResponse = await request.post(
      `/api/exhibitor/participations/${participation.id}/stall`,
      {
        headers: { ...auth(exhibitor.token), "Content-Type": "application/json" },
        data: { stallId: stall.id },
      },
    );
    expect(reserveStallResponse.ok(), `stall reservation failed: ${await reserveStallResponse.text()}`).toBeTruthy();
    const reservedParticipation = (await reserveStallResponse.json()).participation;
    expect(reservedParticipation.status).toBe("stall_reserved");

    // 7. Start stall payment, then complete it through the test payment provider.
    const stallPaymentResponse = await request.post(
      `/api/exhibitor/participations/${participation.id}/payment`,
      { headers: auth(exhibitor.token) },
    );
    expect(stallPaymentResponse.status()).toBe(201);
    const stallPayment = await stallPaymentResponse.json();
    expect(stallPayment.payment.status).toBe("created");

    const stallCompleteResponse = await request.post(
      `/api/payments/${stallPayment.payment.id}/mock-complete`,
      {
        headers: { ...auth(exhibitor.token), "Content-Type": "application/json" },
        data: { outcome: "success" },
      },
    );
    expect(stallCompleteResponse.ok(), `stall payment completion failed: ${await stallCompleteResponse.text()}`).toBeTruthy();
    expect((await stallCompleteResponse.json()).payment.status).toBe("paid");

    // Confirm the business state, not just the payment row.
    const participationAfterPayment = await request.get(
      `/api/exhibitor/participations`,
      { headers: auth(exhibitor.token) },
    );
    expect(participationAfterPayment.ok()).toBeTruthy();
    const participationRows = (await participationAfterPayment.json()).participations;
    const confirmed = participationRows.find((item: { id: string }) => item.id === participation.id);
    expect(confirmed?.status).toBe("confirmed");

    // 8. Visitor signup and paid ticket booking.
    const visitor = await signup(request, VISITOR_EMAIL, "visitor");
    const ticketBookingResponse = await request.post("/api/bookings/tickets", {
      headers: { ...auth(visitor.token), "Content-Type": "application/json", "Idempotency-Key": `critical-ticket-${Date.now()}` },
      data: {
        exhibitionId,
        ticketTypeId: ticketType.id,
        attendeeName: "E2E Critical Visitor",
        attendeeEmail: VISITOR_EMAIL,
        quantity: 1,
      },
    });
    expect(ticketBookingResponse.status(), `ticket booking failed: ${await ticketBookingResponse.text()}`).toBe(201);
    const ticketBooking = await ticketBookingResponse.json();
    expect(ticketBooking.booking.paymentStatus).toBe("created");

    // 9. Complete visitor payment through the same provider pipeline.
    const ticketCompleteResponse = await request.post(
      `/api/payments/${ticketBooking.payment.id}/mock-complete`,
      {
        headers: { ...auth(visitor.token), "Content-Type": "application/json" },
        data: { outcome: "success" },
      },
    );
    expect(ticketCompleteResponse.ok(), `ticket payment completion failed: ${await ticketCompleteResponse.text()}`).toBeTruthy();
    expect((await ticketCompleteResponse.json()).payment.status).toBe("paid");

    const ticketResponse = await request.get(
      `/api/bookings/tickets/${ticketBooking.booking.id}`,
      { headers: auth(visitor.token) },
    );
    expect(ticketResponse.ok()).toBeTruthy();
    expect((await ticketResponse.json()).booking.paymentStatus).toBe("paid");

    // 10. QR retrieval verifies ownership and the persisted QR code.
    const qrResponse = await request.get(
      `/api/bookings/tickets/${ticketBooking.booking.id}/qr`,
      { headers: auth(visitor.token) },
    );
    expect(qrResponse.ok()).toBeTruthy();
    const qr = await qrResponse.json();
    expect(qr.qrCode).toBeTruthy();
    expect(qr.qrImage).toMatch(/^data:image\/png;base64,/);

    // 11. Organizer scans/checks in the paid ticket.
    const checkInResponse = await request.patch(
      `/api/bookings/tickets/${ticketBooking.booking.id}/check-in`,
      {
        headers: { ...auth(organizer.token), "Content-Type": "application/json" },
        data: {},
      },
    );
    expect(checkInResponse.ok(), `check-in failed: ${await checkInResponse.text()}`).toBeTruthy();
    expect((await checkInResponse.json()).booking.checkInStatus).toBe(true);

    // Duplicate check-in must remain rejected.
    const duplicateCheckIn = await request.patch(
      `/api/bookings/tickets/${ticketBooking.booking.id}/check-in`,
      {
        headers: { ...auth(organizer.token), "Content-Type": "application/json" },
        data: {},
      },
    );
    expect(duplicateCheckIn.status()).toBe(409);

    // 12. Exhibitor captures the checked-in visitor as a lead.
    const leadResponse = await request.post("/api/leads", {
      headers: { ...auth(exhibitor.token), "Content-Type": "application/json" },
      data: {
        exhibitionExhibitorId: participation.id,
        ticketBookingId: ticketBooking.booking.id,
        source: "qr_scan",
        priority: "high",
        notes: "P0 critical lifecycle lead",
      },
    });
    expect(leadResponse.status(), `lead capture failed: ${await leadResponse.text()}`).toBe(201);
    const lead = (await leadResponse.json()).lead;
    expect(lead.ticketBookingId).toBe(ticketBooking.booking.id);

    // 13. Verify analytics reflect the lead.
    const exhibitorAnalytics = await request.get("/api/leads/analytics", {
      headers: auth(exhibitor.token),
    });
    expect(exhibitorAnalytics.ok(), `exhibitor analytics failed: ${await exhibitorAnalytics.text()}`).toBeTruthy();
    const analytics = await exhibitorAnalytics.json();
    // GET /api/leads/analytics returns aggregate counts scoped to this exhibitor's
    // businesses (not per-exhibition identifiers). This exhibitor is brand new and
    // captured exactly one lead, so the aggregates must reconcile to that one lead.
    expect(analytics.totalLeads).toBe(1);
    expect(analytics.newLeads).toBe(1);
    expect(analytics.visitorsInteractedWith).toBe(1);

    const organizerAnalytics = await request.get(
      `/api/organizer/analytics/exhibitions/${exhibitionId}`,
      { headers: auth(organizer.token) },
    );
    expect(organizerAnalytics.ok(), `organizer analytics failed: ${await organizerAnalytics.text()}`).toBeTruthy();
    const organizerMetrics = await organizerAnalytics.json() as {
      visitorsOverTime: { count: number }[];
      checkInsOverTime: { count: number }[];
      peakEntryPeriods: { count: number }[];
      ticketSales: { ticketTypeId: string; sold: number; revenue: number }[];
      stallOccupancy: { total: number; sold: number; reserved: number; available: number };
      exhibitorsCount: number;
      leads: { total: number; byStatus: Record<string, number> } | null;
      leadsPerExhibitor: { exhibitionExhibitorId: string; leadCount: number }[] | null;
      revenue: { ticket: number; stall: number; total: number } | null;
    };
    // Reconcile the newly-created Exhibition's analytics with the exact paid,
    // checked-in, stall and lead records from this lifecycle (not merely HTTP 200).
    expect(organizerMetrics.visitorsOverTime.reduce((sum, row) => sum + row.count, 0)).toBe(1);
    expect(organizerMetrics.checkInsOverTime.reduce((sum, row) => sum + row.count, 0)).toBe(1);
    expect(organizerMetrics.peakEntryPeriods.reduce((sum, row) => sum + row.count, 0)).toBe(1);
    expect(organizerMetrics.ticketSales.find((row) => row.ticketTypeId === ticketType.id)).toMatchObject({
      sold: 1,
      revenue: 499,
    });
    expect(organizerMetrics.stallOccupancy.total).toBe(1);
    expect(organizerMetrics.stallOccupancy.sold + organizerMetrics.stallOccupancy.reserved).toBe(1);
    expect(organizerMetrics.exhibitorsCount).toBe(1);
    expect(organizerMetrics.leads).toEqual({ total: 1, byStatus: { new: 1 } });
    expect(organizerMetrics.leadsPerExhibitor).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ exhibitionExhibitorId: participation.id, leadCount: 1 }),
      ]),
    );
    expect(organizerMetrics.revenue).toEqual({ ticket: 499, stall: 4000, total: 4499 });
  });
});


test("legacy linked Exhibition BookingFlow stays within 320px through tickets, details, payment and confirmation", async ({ request, page }) => {
  test.setTimeout(120_000);
  const suffix = Date.now();
  const organizer = await signup(request, `mobile-booking-organizer-${suffix}@example.com`, "exhibitor");
  const exhibitionResponse = await request.post("/api/exhibitions", {
    headers: { ...auth(organizer.token), "Content-Type": "application/json" },
    data: {
      name: `Mobile Booking Exhibition ${suffix}`,
      status: "live",
      visibility: "public",
      venue: "Mobile Booking Venue",
      city: "Ahmedabad",
      startDate: "2027-06-01",
      endDate: "2027-06-02",
      ticketTypes: [],
      stalls: [],
    },
  });
  expect(exhibitionResponse.status(), await exhibitionResponse.text()).toBe(201);
  const exhibition = (await exhibitionResponse.json()).exhibition as { id: string };
  const ticketResponse = await request.post(`/api/exhibitions/${exhibition.id}/tickets`, {
    headers: { ...auth(organizer.token), "Content-Type": "application/json" },
    data: {
      name: "Mobile Visitor Pass",
      price: 499,
      quantity: 10,
      taxPercent: 0,
      visible: true,
    },
  });
  expect(ticketResponse.status(), await ticketResponse.text()).toBe(201);
  const ticket = (await ticketResponse.json()).ticket as { id: string };

  const visitor = await signup(request, `mobile-booking-visitor-${suffix}@example.com`, "visitor");
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), visitor.token);
  await page.setViewportSize({ width: 320, height: 780 });

  // This test deliberately exercises the legacy compatibility path. The
  // canonical linked-Event checkout is covered separately by
  // linked-exhibition-checkout-real.spec.ts.
  await page.route(`**/api/public/exhibitions/${exhibition.id}`, async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.exhibition.linkedEventCheckoutEnabled = false;
    await route.fulfill({ response, body: JSON.stringify(payload) });
  });

  await page.goto(`/book/${exhibition.id}?ticket=${ticket.id}`);
  const assertNoHorizontalOverflow = async (step: string) => {
    const widths = await page.evaluate(() => ({
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    expect(widths.document, `${step}: document must not overflow the viewport`).toBeLessThanOrEqual(widths.viewport);
    expect(widths.body, `${step}: body must not overflow the viewport`).toBeLessThanOrEqual(widths.viewport);
  };

  await expect(page.getByRole("heading", { name: "Select Quantity & Date" })).toBeVisible();
  await assertNoHorizontalOverflow("tickets");
  await page.getByLabel("Select Visit Date").fill("2027-06-01");
  await page.getByRole("button", { name: "Continue to Details" }).click();

  await expect(page.getByRole("heading", { name: "Your Details" })).toBeVisible();
  await assertNoHorizontalOverflow("details");
  await page.getByLabel("Full Name").fill("Mobile E2E Visitor");
  await page.getByLabel("Phone Number").fill("9876543210");
  await page.getByLabel("Email Address").fill(`mobile-booking-visitor-${suffix}@example.com`);
  await page.getByRole("button", { name: "Continue to Payment" }).click();

  await expect(page.getByRole("heading", { name: "Payment" })).toBeVisible();
  await assertNoHorizontalOverflow("payment");
  await page.getByRole("button", { name: /^Pay ₹/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Test Payment Gateway" })).toBeVisible();
  await assertNoHorizontalOverflow("payment dialog");
  await page.getByRole("button", { name: "Simulate Success" }).click();

  await expect(page.getByRole("heading", { name: /Booking confirmed/i })).toBeVisible();
  await expect(page.getByRole("img", { name: "Ticket QR code" })).toBeVisible();
  await assertNoHorizontalOverflow("confirmation");
});
