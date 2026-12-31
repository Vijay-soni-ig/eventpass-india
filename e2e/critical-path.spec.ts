import { test, expect, type APIRequestContext } from "@playwright/test";
import { markExhibitorKycVerified } from "./helpers/kyc";

/** Nobody gets in before the first day, so an event whose tickets are scanned starts today. */
// Days are Indian calendar days, as on the site: between midnight and 5:30 am in India the UTC day is yesterday.
const indianNow = Date.now() + 5.5 * 3_600_000;
const firstDay = new Date(indianNow).toISOString().slice(0, 10);
const lastDay = new Date(indianNow + 86_400_000).toISOString().slice(0, 10);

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
      // A business applies under its name.
      ...(userType === "exhibitor" ? { companyName: "E2E Critical Exhibits" } : {}),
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
        startDate: firstDay,
        endDate: lastDay,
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

    // 8. Visitor signup and a paid ticket from the exhibition's Event ticket checkout.
    const visitor = await signup(request, VISITOR_EMAIL, "visitor");
    const publicTicket = publicTicketsPayload.ticketTypes.find((item: { id: string }) => item.id === ticketType.id) as { eventTicketTypeId?: string };
    expect(publicTicket.eventTicketTypeId, "the exhibition ticket type must be sold as an Event ticket type").toBeTruthy();
    const reservationResponse = await request.post("/api/event-ticket-reservations", {
      headers: { ...auth(visitor.token), "Idempotency-Key": `critical-reservation-${Date.now()}` },
      data: {
        eventTicketTypeId: publicTicket.eventTicketTypeId,
        attendeeName: "E2E Critical Visitor",
        attendeeEmail: VISITOR_EMAIL,
        quantity: 1,
        visitDate: firstDay,
      },
    });
    expect(reservationResponse.status(), `ticket reservation failed: ${await reservationResponse.text()}`).toBe(201);
    const reservation = (await reservationResponse.json()).reservation as { id: string };
    const orderResponse = await request.post("/api/event-ticket-orders", {
      headers: auth(visitor.token),
      data: { reservationId: reservation.id },
    });
    expect(orderResponse.status(), `ticket order failed: ${await orderResponse.text()}`).toBe(201);
    const ticketOrder = await orderResponse.json() as { order: { id: string; status: string }; payment: { id: string; status: string } };
    expect(ticketOrder.order.status).toBe("PAYMENT_PENDING");

    // 9. Complete visitor payment through the same provider pipeline.
    const ticketCompleteResponse = await request.post(
      `/api/payments/${ticketOrder.payment.id}/mock-complete`,
      {
        headers: { ...auth(visitor.token), "Content-Type": "application/json" },
        data: { outcome: "success" },
      },
    );
    expect(ticketCompleteResponse.ok(), `ticket payment completion failed: ${await ticketCompleteResponse.text()}`).toBeTruthy();
    expect((await ticketCompleteResponse.json()).payment.status).toBe("paid");

    const mineResponse = await request.get("/api/event-tickets/mine", { headers: auth(visitor.token) });
    expect(mineResponse.ok(), await mineResponse.text()).toBeTruthy();
    const visitorTicket = (await mineResponse.json()).tickets.find((item: { orderId: string }) => item.orderId === ticketOrder.order.id) as { id: string; status: string };
    expect(visitorTicket?.status).toBe("ACTIVE");

    // 10. QR retrieval verifies ownership and returns the signed payload.
    const qrResponse = await request.get(`/api/event-tickets/${visitorTicket.id}/qr`, { headers: auth(visitor.token) });
    expect(qrResponse.ok(), await qrResponse.text()).toBeTruthy();
    const qr = await qrResponse.json();
    expect(qr.payload).toBeTruthy();
    expect(qr.qrImage).toMatch(/^data:image\/png;base64,/);

    // 11. Organizer scans/checks in the paid ticket.
    const checkInResponse = await request.post("/api/event-ticket-check-ins", {
      headers: { ...auth(organizer.token), "Content-Type": "application/json" },
      data: { qrPayload: qr.payload, eventId },
    });
    expect(checkInResponse.status(), `check-in failed: ${await checkInResponse.text()}`).toBe(200);
    expect((await checkInResponse.json()).ticket.status).toBe("USED");

    // Duplicate check-in must remain rejected.
    const duplicateCheckIn = await request.post("/api/event-ticket-check-ins", {
      headers: { ...auth(organizer.token), "Content-Type": "application/json" },
      data: { qrPayload: qr.payload, eventId },
    });
    expect(duplicateCheckIn.status()).toBe(409);

    // 12. Exhibitor captures the checked-in visitor as a lead, from the same QR code.
    const contextsResponse = await request.get("/api/event-leads/capture-contexts", { headers: auth(exhibitor.token) });
    expect(contextsResponse.ok(), await contextsResponse.text()).toBeTruthy();
    const captureContext = (await contextsResponse.json()).contexts.find(
      (context: { exhibitionExhibitorId: string | null }) => context.exhibitionExhibitorId === participation.id,
    ) as { eventId: string; exhibitorBusinessId: string; exhibitionExhibitorId: string };
    expect(captureContext, "the confirmed exhibitor must be able to capture leads at this exhibition").toBeTruthy();
    expect(captureContext.eventId).toBe(eventId);
    const resolveResponse = await request.post("/api/event-leads/capture-contexts/resolve-qr", {
      headers: { ...auth(exhibitor.token), "Content-Type": "application/json" },
      data: { eventId, exhibitorBusinessId: captureContext.exhibitorBusinessId, exhibitionExhibitorId: participation.id, qrPayload: qr.payload },
    });
    expect(resolveResponse.ok(), `lead QR resolve failed: ${await resolveResponse.text()}`).toBeTruthy();
    expect((await resolveResponse.json()).ticket.id).toBe(visitorTicket.id);
    const leadResponse = await request.post("/api/event-leads/from-ticket", {
      headers: { ...auth(exhibitor.token), "Content-Type": "application/json" },
      data: {
        eventId,
        ticketId: visitorTicket.id,
        exhibitorBusinessId: captureContext.exhibitorBusinessId,
        exhibitionExhibitorId: participation.id,
        priority: "HIGH",
        notes: "P0 critical lifecycle lead",
      },
    });
    expect(leadResponse.status(), `lead capture failed: ${await leadResponse.text()}`).toBe(201);
    const exhibitorLeads = await request.get(`/api/event-leads?eventId=${eventId}&exhibitorBusinessId=${captureContext.exhibitorBusinessId}`, {
      headers: auth(exhibitor.token),
    });
    expect(exhibitorLeads.ok(), await exhibitorLeads.text()).toBeTruthy();
    const leadsPayload = await exhibitorLeads.json();
    expect(leadsPayload.pagination.total).toBe(1);
    expect(leadsPayload.leads[0].ticketId).toBe(visitorTicket.id);

    // 13. Verify the exhibition analytics reflect the paid, checked-in ticket, the stall and the lead.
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
    // checked-in and stall records from this lifecycle (not merely HTTP 200).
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
    // The lead the exhibitor captured from the visitor's ticket counts in the exhibition's analytics.
    expect(organizerMetrics.leads).toEqual({ total: 1, byStatus: { new: 1 } });
    expect(organizerMetrics.leadsPerExhibitor).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ exhibitionExhibitorId: participation.id, leadCount: 1 }),
      ]),
    );
    expect(organizerMetrics.revenue).toEqual({ ticket: 499, stall: 4000, total: 4499 });
  });
});


test("an old /book/ link lands on the one Event ticket checkout and stays within 320px", async ({ request, page }) => {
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
      startDate: firstDay,
      endDate: lastDay,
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

  await page.goto(`/book/${exhibition.id}?ticket=${ticket.id}`);
  await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/event\/[^/]+\/tickets$/);
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
  const widths = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(widths.document, "ticket checkout: document must not overflow the viewport").toBeLessThanOrEqual(widths.viewport);
  expect(widths.body, "ticket checkout: body must not overflow the viewport").toBeLessThanOrEqual(widths.viewport);
});
