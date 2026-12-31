const { PrismaClient } = require("../server/node_modules/@prisma/client");
const { at } = require("./seed-dates.cjs");

const prisma = new PrismaClient();

const E2E_CATEGORY_ID = "e2e-category-conferences";
const E2E_GENRE_ID = "e2e-genre-keynotes";
const E2E_LANGUAGE_ID = "e2e-language-konkani";
const E2E_FORMAT_ID = "e2e-format-panel";

async function main() {
  // Many e2e flows create several standalone events as the seeded organizers. The Starter free trial allows one
  // event in total, so give e2e organizers an active Enterprise subscription (e2e database only).
  await prisma.subscription.updateMany({ data: { planId: "plan-enterprise", status: "active" } });

  // A deterministic category so the discovery category filter has something real to filter by.
  await prisma.eventCategory.upsert({
    where: { id: E2E_CATEGORY_ID },
    update: { name: "E2E Conferences", slug: "e2e-conferences", active: true },
    create: { id: E2E_CATEGORY_ID, name: "E2E Conferences", slug: "e2e-conferences", active: true },
  });
  // A genre under it, set on the public event, for the Genre filter and the detail page.
  await prisma.eventCategory.upsert({
    where: { id: E2E_GENRE_ID },
    update: { name: "E2E Keynotes", slug: "e2e-conferences-keynotes", parentCategoryId: E2E_CATEGORY_ID, active: true },
    create: { id: E2E_GENRE_ID, name: "E2E Keynotes", slug: "e2e-conferences-keynotes", parentCategoryId: E2E_CATEGORY_ID, active: true },
  });

  // A language the public event is held in, for the Language filter and the detail page.
  await prisma.eventLanguage.upsert({
    where: { id: E2E_LANGUAGE_ID },
    update: { name: "E2E Konkani", slug: "e2e-konkani", active: true },
    create: { id: E2E_LANGUAGE_ID, name: "E2E Konkani", slug: "e2e-konkani", active: true },
  });

  // A format (session style) the public event has, for the Format filter and the detail page.
  await prisma.eventFormat.upsert({
    where: { id: E2E_FORMAT_ID },
    update: { name: "E2E Panel", slug: "e2e-panel", active: true },
    create: { id: E2E_FORMAT_ID, name: "E2E Panel", slug: "e2e-panel", active: true },
  });

  await prisma.event.upsert({
    where: { id: "e2e-public-event-001" },
    update: {
      organizerId: "5eed0000-0000-4000-8000-000000000001",
      ownerId: "seed-user-org1-owner",
      title: "E2E Public Conference 2026",
      slug: "e2e-public-conference-2026",
      description: "Browser E2E verification event.",
      eventType: "CONFERENCE",
      categoryId: E2E_CATEGORY_ID,
      genreId: E2E_GENRE_ID,
      languages: { set: [{ id: E2E_LANGUAGE_ID }] },
      formatId: E2E_FORMAT_ID,
      status: "PUBLISHED",
      visibility: "public",
      startDate: at("2026-12-10T00:00:00.000Z"),
      endDate: at("2026-12-11T00:00:00.000Z"),
      timezone: "Asia/Kolkata",
      venue: "E2E Convention Centre",
      city: "Ahmedabad",
      refundPolicy: "E2E test policy",
      terms: "E2E test terms",
      archivedAt: null,
    },
    create: {
      id: "e2e-public-event-001",
      organizerId: "5eed0000-0000-4000-8000-000000000001",
      ownerId: "seed-user-org1-owner",
      title: "E2E Public Conference 2026",
      slug: "e2e-public-conference-2026",
      description: "Browser E2E verification event.",
      eventType: "CONFERENCE",
      categoryId: E2E_CATEGORY_ID,
      genreId: E2E_GENRE_ID,
      languages: { connect: [{ id: E2E_LANGUAGE_ID }] },
      formatId: E2E_FORMAT_ID,
      status: "PUBLISHED",
      visibility: "public",
      startDate: at("2026-12-10T00:00:00.000Z"),
      endDate: at("2026-12-11T00:00:00.000Z"),
      timezone: "Asia/Kolkata",
      venue: "E2E Convention Centre",
      city: "Ahmedabad",
      refundPolicy: "E2E test policy",
      terms: "E2E test terms",
    },
  });

  // Isolated fixture for sponsor/vendor specialization tests. Keep these modules off
  // e2e-public-event-001 because that event validates standalone Universal Event boundaries.
  await prisma.event.upsert({
    where: { id: "e2e-specialization-event-001" },
    update: {
      organizerId: "5eed0000-0000-4000-8000-000000000001", ownerId: "seed-user-org1-owner",
      title: "E2E Sponsor and Vendor Event", slug: "e2e-sponsor-vendor-event",
      description: "Dedicated specialization regression fixture.", eventType: "CONFERENCE",
      categoryId: E2E_CATEGORY_ID, status: "PUBLISHED", visibility: "public",
      startDate: at("2026-12-18T00:00:00.000Z"), endDate: at("2026-12-19T00:00:00.000Z"),
      timezone: "Asia/Kolkata", venue: "E2E Convention Centre", city: "Ahmedabad",
      archivedAt: null,
    },
    create: {
      id: "e2e-specialization-event-001", organizerId: "5eed0000-0000-4000-8000-000000000001",
      ownerId: "seed-user-org1-owner", title: "E2E Sponsor and Vendor Event",
      slug: "e2e-sponsor-vendor-event", description: "Dedicated specialization regression fixture.",
      eventType: "CONFERENCE", categoryId: E2E_CATEGORY_ID, status: "PUBLISHED", visibility: "public",
      startDate: at("2026-12-18T00:00:00.000Z"), endDate: at("2026-12-19T00:00:00.000Z"),
      timezone: "Asia/Kolkata", venue: "E2E Convention Centre", city: "Ahmedabad",
    },
  });
  for (const moduleType of ["SPONSORS", "VENDORS"]) {
    await prisma.eventModuleEnablement.upsert({
      where: { eventId_moduleType: { eventId: "e2e-specialization-event-001", moduleType } },
      update: { enabled: true },
      create: { eventId: "e2e-specialization-event-001", moduleType, enabled: true },
    });
  }

  // Explicitly disable participant-style modules on the standalone conference fixture.
  // Upserts make this deterministic even when CI reuses a database across reruns.
  for (const moduleType of ["PARTICIPANTS", "SPEAKERS", "SPONSORS", "PARTNERS", "VENDORS"]) {
    await prisma.eventModuleEnablement.upsert({
      where: { eventId_moduleType: { eventId: "e2e-public-event-001", moduleType } },
      update: { enabled: false },
      create: { eventId: "e2e-public-event-001", moduleType, enabled: false },
    });
  }

  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: "e2e-public-event-001", moduleType: "REGISTRATION" } },
    update: { enabled: true },
    create: { eventId: "e2e-public-event-001", moduleType: "REGISTRATION", enabled: true },
  });

  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: "e2e-public-event-001", moduleType: "TICKETING" } },
    update: { enabled: true },
    create: { eventId: "e2e-public-event-001", moduleType: "TICKETING", enabled: true },
  });


  await prisma.eventTicketType.upsert({
    where: { id: "11111111-1111-4111-8111-111111111111" },
    update: {
      eventId: "e2e-public-event-001", name: "E2E Free Visitor Pass", description: "Deterministic universal ticketing fixture.",
      price: 0, currency: "INR", capacity: 100, maxPerOrder: 5, maxPerAttendee: 5,
      status: "ACTIVE", sortOrder: 1, saleStartsAt: null, saleEndsAt: null,
    },
    create: {
      id: "11111111-1111-4111-8111-111111111111", eventId: "e2e-public-event-001", name: "E2E Free Visitor Pass",
      description: "Deterministic universal ticketing fixture.", price: 0, currency: "INR", capacity: 100,
      maxPerOrder: 5, maxPerAttendee: 5, status: "ACTIVE", sortOrder: 1,
    },
  });

  await prisma.event.upsert({
    where: { id: "e2e-linked-event-001" },
    update: { organizerId: "5eed0000-0000-4000-8000-000000000001", ownerId: "seed-user-org1-owner", title: "E2E Linked Exhibition Event 2026", slug: "e2e-linked-exhibition-event-2026", description: "Deterministic linked Exhibition Event detail fixture.", eventType: "EXHIBITION", status: "PUBLISHED", visibility: "public", startDate: at("2026-12-12T00:00:00.000Z"), endDate: at("2026-12-13T00:00:00.000Z"), timezone: "Asia/Kolkata", venue: "E2E Linked Exhibition Centre", city: "Ahmedabad", archivedAt: null },
    create: { id: "e2e-linked-event-001", organizerId: "5eed0000-0000-4000-8000-000000000001", ownerId: "seed-user-org1-owner", title: "E2E Linked Exhibition Event 2026", slug: "e2e-linked-exhibition-event-2026", description: "Deterministic linked Exhibition Event detail fixture.", eventType: "EXHIBITION", status: "PUBLISHED", visibility: "public", startDate: at("2026-12-12T00:00:00.000Z"), endDate: at("2026-12-13T00:00:00.000Z"), timezone: "Asia/Kolkata", venue: "E2E Linked Exhibition Centre", city: "Ahmedabad", archivedAt: null },
  });

  const linkedExhibition = await prisma.exhibition.upsert({
    where: { id: "e2e-linked-exhibition-001" },
    update: { ownerId: "seed-user-org1-owner", organizerId: "5eed0000-0000-4000-8000-000000000001", name: "E2E Linked Exhibition 2026", description: "Deterministic linked Exhibition compatibility fixture.", venue: "E2E Linked Exhibition Centre", city: "Ahmedabad", startDate: at("2026-12-12T00:00:00.000Z"), endDate: at("2026-12-13T00:00:00.000Z"), status: "live", visibility: "public", eventId: "e2e-linked-event-001" },
    create: { id: "e2e-linked-exhibition-001", ownerId: "seed-user-org1-owner", organizerId: "5eed0000-0000-4000-8000-000000000001", name: "E2E Linked Exhibition 2026", description: "Deterministic linked Exhibition compatibility fixture.", venue: "E2E Linked Exhibition Centre", city: "Ahmedabad", startDate: at("2026-12-12T00:00:00.000Z"), endDate: at("2026-12-13T00:00:00.000Z"), status: "live", visibility: "public", eventId: "e2e-linked-event-001" },
  });

  await prisma.event.update({
    where: { id: "e2e-linked-event-001" },
    data: { exhibition: { connect: { id: linkedExhibition.id } } },
  });

  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: "e2e-linked-event-001", moduleType: "TICKETING" } },
    update: { enabled: true },
    create: { eventId: "e2e-linked-event-001", moduleType: "TICKETING", enabled: true },
  });

  // A second published event with Check-in on, so the scanner UI test can pick
  // the wrong event and see a ticket refused for it.
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: "e2e-linked-event-001", moduleType: "CHECK_IN" } },
    update: { enabled: true },
    create: { eventId: "e2e-linked-event-001", moduleType: "CHECK_IN", enabled: true },
  });

  await prisma.ticketType.upsert({
    where: { id: "e2e-linked-exhibition-ticket-001" },
    update: { exhibitionId: linkedExhibition.id, name: "E2E Linked Visitor Pass", price: 250, quantity: 100, taxPercent: 0, visible: true },
    create: { id: "e2e-linked-exhibition-ticket-001", exhibitionId: linkedExhibition.id, name: "E2E Linked Visitor Pass", price: 250, quantity: 100, taxPercent: 0, visible: true },
  });

  // Dedicated real-cutover fixture uses UUID identifiers because canonical
  // Event analytics and ticket reservation contracts validate UUIDs. It is
  // created only in the isolated feature-flagged lifecycle job.
  if (process.env.E2E_LINKED_EXHIBITION_CHECKOUT_ENABLED === "true") {
    const checkoutEventId = "a9310000-0000-4000-8000-000000000001";
    const checkoutExhibitionId = "a9310000-0000-4000-8000-000000000002";
    const checkoutTicketTypeId = "a9310000-0000-4000-8000-000000000003";
    // Today in India: between midnight and 5:30 am there, the UTC day is yesterday.
    const checkoutStartDate = new Date(Date.now() + 5.5 * 3_600_000);
    checkoutStartDate.setUTCHours(0, 0, 0, 0);
    // It starts today: the test also scans the ticket, and nobody gets in before the first day.
    const checkoutEndDate = new Date(checkoutStartDate);
    checkoutEndDate.setUTCDate(checkoutEndDate.getUTCDate() + 1);

    await prisma.event.upsert({
      where: { id: checkoutEventId },
      update: {
        organizerId: "5eed0000-0000-4000-8000-000000000001",
        ownerId: "seed-user-org1-owner",
        title: "E2E Linked Checkout Event 2026",
        slug: "e2e-linked-checkout-event-2026",
        description: "Dedicated real linked Exhibition checkout lifecycle fixture.",
        eventType: "EXHIBITION",
        status: "DRAFT",
        visibility: "public",
        startDate: checkoutStartDate,
        endDate: checkoutEndDate,
        timezone: "Asia/Kolkata",
        venue: "E2E Linked Checkout Centre",
        city: "Ahmedabad",
        archivedAt: null,
      },
      create: {
        id: checkoutEventId,
        organizerId: "5eed0000-0000-4000-8000-000000000001",
        ownerId: "seed-user-org1-owner",
        title: "E2E Linked Checkout Event 2026",
        slug: "e2e-linked-checkout-event-2026",
        description: "Dedicated real linked Exhibition checkout lifecycle fixture.",
        eventType: "EXHIBITION",
        status: "DRAFT",
        visibility: "public",
        startDate: checkoutStartDate,
        endDate: checkoutEndDate,
        timezone: "Asia/Kolkata",
        venue: "E2E Linked Checkout Centre",
        city: "Ahmedabad",
        archivedAt: null,
      },
    });

    const checkoutExhibition = await prisma.exhibition.upsert({
      where: { id: checkoutExhibitionId },
      update: {
        ownerId: "seed-user-org1-owner",
        organizerId: "5eed0000-0000-4000-8000-000000000001",
        name: "E2E Linked Checkout Exhibition 2026",
        description: "Dedicated real linked Exhibition checkout lifecycle fixture.",
        venue: "E2E Linked Checkout Centre",
        city: "Ahmedabad",
        startDate: checkoutStartDate,
        endDate: checkoutEndDate,
        status: "draft",
        visibility: "public",
        eventId: checkoutEventId,
      },
      create: {
        id: checkoutExhibitionId,
        ownerId: "seed-user-org1-owner",
        organizerId: "5eed0000-0000-4000-8000-000000000001",
        name: "E2E Linked Checkout Exhibition 2026",
        description: "Dedicated real linked Exhibition checkout lifecycle fixture.",
        venue: "E2E Linked Checkout Centre",
        city: "Ahmedabad",
        startDate: checkoutStartDate,
        endDate: checkoutEndDate,
        status: "draft",
        visibility: "public",
        eventId: checkoutEventId,
      },
    });

    await prisma.event.update({
      where: { id: checkoutEventId },
      data: { exhibition: { connect: { id: checkoutExhibition.id } } },
    });

    for (const moduleType of ["TICKETING", "CHECK_IN", "ANALYTICS"]) {
      await prisma.eventModuleEnablement.upsert({
        where: { eventId_moduleType: { eventId: checkoutEventId, moduleType } },
        update: { enabled: true },
        create: { eventId: checkoutEventId, moduleType, enabled: true },
      });
    }

    const checkoutTicketType = await prisma.ticketType.upsert({
      where: { id: checkoutTicketTypeId },
      update: {
        exhibitionId: checkoutExhibition.id,
        name: "E2E Linked Visitor Pass",
        price: 250,
        quantity: 100,
        taxPercent: 0,
        visible: true,
      },
      create: {
        id: checkoutTicketTypeId,
        exhibitionId: checkoutExhibition.id,
        name: "E2E Linked Visitor Pass",
        price: 250,
        quantity: 100,
        taxPercent: 0,
        visible: true,
      },
    });

    await prisma.eventTicketType.upsert({
      where: { legacyTicketTypeId: checkoutTicketType.id },
      update: {
        eventId: checkoutEventId,
        name: checkoutTicketType.name,
        description: null,
        price: checkoutTicketType.price,
        currency: "INR",
        capacity: checkoutTicketType.quantity,
        maxPerOrder: Math.min(10, checkoutTicketType.quantity),
        maxPerAttendee: null,
        saleStartsAt: null,
        saleEndsAt: null,
        status: "ACTIVE",
        sortOrder: 0,
      },
      create: {
        eventId: checkoutEventId,
        legacyTicketTypeId: checkoutTicketType.id,
        name: checkoutTicketType.name,
        price: checkoutTicketType.price,
        currency: "INR",
        capacity: checkoutTicketType.quantity,
        maxPerOrder: Math.min(10, checkoutTicketType.quantity),
        status: "ACTIVE",
        sortOrder: 0,
      },
    });
  }

  // Dedicated standalone Event for the exhibitor application UI lifecycle.
  // Reset only this E2E fixture so repeated CI runs start with no application.
  const exhibitorApplicationsEventId = "e2e-exhibitor-applications-event-001";
  await prisma.eventExhibitorParticipation.deleteMany({ where: { eventId: exhibitorApplicationsEventId } });
  await prisma.event.upsert({
    where: { id: exhibitorApplicationsEventId },
    update: {
      organizerId: "5eed0000-0000-4000-8000-000000000001",
      ownerId: "seed-user-org1-owner",
      title: "E2E Standalone Exhibitor Event 2026",
      slug: "e2e-standalone-exhibitor-event-2026",
      description: "Standalone Event exhibitor application browser fixture.",
      eventType: "CONFERENCE",
      categoryId: E2E_CATEGORY_ID,
      status: "PUBLISHED",
      visibility: "public",
      startDate: at("2027-01-15T00:00:00.000Z"),
      endDate: at("2027-01-16T00:00:00.000Z"),
      timezone: "Asia/Kolkata",
      venue: "E2E Exhibitor Convention Centre",
      city: "Ahmedabad",
      archivedAt: null,
    },
    create: {
      id: exhibitorApplicationsEventId,
      organizerId: "5eed0000-0000-4000-8000-000000000001",
      ownerId: "seed-user-org1-owner",
      title: "E2E Standalone Exhibitor Event 2026",
      slug: "e2e-standalone-exhibitor-event-2026",
      description: "Standalone Event exhibitor application browser fixture.",
      eventType: "CONFERENCE",
      categoryId: E2E_CATEGORY_ID,
      status: "PUBLISHED",
      visibility: "public",
      startDate: at("2027-01-15T00:00:00.000Z"),
      endDate: at("2027-01-16T00:00:00.000Z"),
      timezone: "Asia/Kolkata",
      venue: "E2E Exhibitor Convention Centre",
      city: "Ahmedabad",
    },
  });
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: exhibitorApplicationsEventId, moduleType: "EXHIBITORS" } },
    update: { enabled: true },
    create: { eventId: exhibitorApplicationsEventId, moduleType: "EXHIBITORS", enabled: true },
  });

  await prisma.event.upsert({
    where: { id: "e2e-hidden-event-001" },
    update: {
      organizerId: "5eed0000-0000-4000-8000-000000000001",
      ownerId: "seed-user-org1-owner",
      title: "E2E Hidden Conference 2026",
      slug: "e2e-hidden-conference-2026",
      description: "Browser E2E hidden-event verification.",
      eventType: "CONFERENCE",
      status: "DRAFT",
      visibility: "private",
      startDate: at("2026-12-15T00:00:00.000Z"),
      endDate: at("2026-12-16T00:00:00.000Z"),
      timezone: "Asia/Kolkata",
      venue: "E2E Private Venue",
      city: "Ahmedabad",
      archivedAt: null,
    },
    create: {
      id: "e2e-hidden-event-001",
      organizerId: "5eed0000-0000-4000-8000-000000000001",
      ownerId: "seed-user-org1-owner",
      title: "E2E Hidden Conference 2026",
      slug: "e2e-hidden-conference-2026",
      description: "Browser E2E hidden-event verification.",
      eventType: "CONFERENCE",
      status: "DRAFT",
      visibility: "private",
      startDate: at("2026-12-15T00:00:00.000Z"),
      endDate: at("2026-12-16T00:00:00.000Z"),
      timezone: "Asia/Kolkata",
      venue: "E2E Private Venue",
      city: "Ahmedabad",
    },
  });

  console.log("Seeded public and hidden universal events");
}


async function seedUniversalLeadCapture() {
  const crypto = require("crypto");
  const qrSecret = process.env.TICKET_QR_SECRET || process.env.JWT_SECRET || "ci-test-secret";
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: "seed-exhibition-1" } });
  // Its tickets are scanned, and nobody gets in before the first day, so it runs today and tomorrow.
  const leadExpoStart = new Date(Date.now() + 5.5 * 3_600_000);
  leadExpoStart.setUTCHours(0, 0, 0, 0);
  const leadExpoEnd = new Date(leadExpoStart.getTime() + 24 * 60 * 60 * 1000);
  await prisma.event.upsert({
    where: { id: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001" },
    update: { organizerId: exhibition.organizerId, ownerId: exhibition.ownerId, title: "E2E Lead Capture Expo 2026", slug: "e2e-lead-capture-expo-2026", description: "Dedicated universal lead capture E2E event.", eventType: "EXHIBITION", status: "PUBLISHED", visibility: "public", startDate: leadExpoStart, endDate: leadExpoEnd, timezone: "Asia/Kolkata", venue: exhibition.venue, city: exhibition.city, archivedAt: null },
    create: { id: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", organizerId: exhibition.organizerId, ownerId: exhibition.ownerId, title: "E2E Lead Capture Expo 2026", slug: "e2e-lead-capture-expo-2026", description: "Dedicated universal lead capture E2E event.", eventType: "EXHIBITION", status: "PUBLISHED", visibility: "public", startDate: leadExpoStart, endDate: leadExpoEnd, timezone: "Asia/Kolkata", venue: exhibition.venue, city: exhibition.city },
  });
  await prisma.exhibition.update({ where: { id: exhibition.id }, data: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001" } });
  const biz1User = await prisma.user.findUniqueOrThrow({ where: { email: "biz1.staff@eventpass.test" } });
  const biz1Membership = await prisma.exhibitorMembership.findFirst({
    where: { userId: biz1User.id, status: "active" },
    select: { exhibitorBusinessId: true },
  });
  if (!biz1Membership) throw new Error("biz1 staff user has no active exhibitor membership");
  await prisma.exhibitionExhibitor.upsert({
    where: { exhibitionId_exhibitorBusinessId: { exhibitionId: exhibition.id, exhibitorBusinessId: biz1Membership.exhibitorBusinessId } },
    update: { status: "confirmed", confirmedAt: new Date() },
    create: { exhibitionId: exhibition.id, exhibitorBusinessId: biz1Membership.exhibitorBusinessId, status: "confirmed", confirmedAt: new Date() },
  });
  // FLOOR_PLAN: seed-exhibition-1 is linked to this event and the floor-plan specs drive its floor-plan API. Every real
  // exhibition-linked event gets FLOOR_PLAN by default (DEFAULT_EXHIBITION_MODULES), and the API now enforces it.
  for (const moduleType of ["TICKETING", "FLOOR_PLAN", "CHECK_IN", "LEADS", "PARTICIPANTS", "SPEAKERS", "SPONSORS", "PARTNERS", "VENDORS"]) {
    await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", moduleType } }, update: { enabled: true }, create: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", moduleType, enabled: true } });
  }
  const ticketType = await prisma.eventTicketType.upsert({
    where: { id: "e2e-lead-ticket-type-001" },
    update: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", name: "E2E Visitor Pass", price: 0, currency: "INR", capacity: 100, maxPerOrder: 10, status: "ACTIVE" },
    create: { id: "e2e-lead-ticket-type-001", eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", name: "E2E Visitor Pass", price: 0, currency: "INR", capacity: 100, maxPerOrder: 10, status: "ACTIVE" },
  });
  const visitor = await prisma.user.findUniqueOrThrow({ where: { id: "seed-visitor-01" } });
  const payment = await prisma.payment.upsert({ where: { id: "e2e-lead-payment-001" }, update: { amount: 0, currency: "INR", provider: "free", status: "paid", baseAmount: 0, organizerAmount: 0, pricingVersionId: "pv-legacy-unversioned", providerPaymentId: "e2e-lead-payment-verified" }, create: { id: "e2e-lead-payment-001", amount: 0, currency: "INR", provider: "free", status: "paid", baseAmount: 0, organizerAmount: 0, pricingVersionId: "pv-legacy-unversioned", providerPaymentId: "e2e-lead-payment-verified" } });
  const reservation = await prisma.eventTicketReservation.upsert({ where: { id: "e2e-lead-reservation-001" }, update: { eventTicketTypeId: ticketType.id, eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", userId: visitor.id, attendeeName: visitor.fullName || visitor.email, attendeeEmail: visitor.email, attendeePhone: visitor.phone, quantity: 1, unitPrice: 0, currency: "INR", status: "CONVERTED", expiresAt: at("2026-12-19T00:00:00.000Z") }, create: { id: "e2e-lead-reservation-001", eventTicketTypeId: ticketType.id, eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", userId: visitor.id, attendeeName: visitor.fullName || visitor.email, attendeeEmail: visitor.email, attendeePhone: visitor.phone, quantity: 1, unitPrice: 0, currency: "INR", status: "CONVERTED", expiresAt: at("2026-12-19T00:00:00.000Z") } });
  const order = await prisma.eventTicketOrder.upsert({ where: { id: "e2e-lead-order-001" }, update: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", userId: visitor.id, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID", idempotencyKey: "e2e-lead-order-001" }, create: { id: "e2e-lead-order-001", eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", userId: visitor.id, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID", idempotencyKey: "e2e-lead-order-001" } });
  // The order covers its reservation through reservation.orderId.
  await prisma.eventTicketReservation.update({ where: { id: reservation.id }, data: { orderId: order.id } });
  const makeQr = (id, code) => { const raw = crypto.createHmac("sha256", qrSecret).update(id + "." + code).digest("base64url"); return { code, hash: crypto.createHash("sha256").update(raw).digest("hex"), payload: `ETX1.${code}.${raw}` }; };
  const used = makeQr("e2e-lead-ticket-used-001", "ETX-E2E-USED-001");
  const active = makeQr("e2e-lead-ticket-active-001", "ETX-E2E-ACTIVE-001");
  for (const t of [{ id: "e2e-lead-ticket-used-001", ...used, status: "USED", checkedInAt: new Date() }, { id: "e2e-lead-ticket-active-001", ...active, status: "ACTIVE", checkedInAt: null }]) {
    await prisma.eventTicket.upsert({ where: { id: t.id }, update: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", eventTicketOrderId: order.id, eventTicketTypeId: ticketType.id, userId: visitor.id, attendeeName: visitor.fullName || visitor.email, attendeeEmail: visitor.email, attendeePhone: visitor.phone, ticketCode: t.code, qrTokenHash: t.hash, status: t.status, checkedInAt: t.checkedInAt }, create: { id: t.id, eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", eventTicketOrderId: order.id, eventTicketTypeId: ticketType.id, userId: visitor.id, attendeeName: visitor.fullName || visitor.email, attendeeEmail: visitor.email, attendeePhone: visitor.phone, ticketCode: t.code, qrTokenHash: t.hash, status: t.status, checkedInAt: t.checkedInAt } });
  }
  await prisma.eventTicketCheckIn.upsert({
    where: { id: "e2e-lead-checkin-001" },
    update: {
      eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001",
      eventTicketId: "e2e-lead-ticket-used-001",
      scannedByUserId: "seed-user-org1-owner",
      method: "QR",
      scannedAt: new Date(),
    },
    create: {
      id: "e2e-lead-checkin-001",
      eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001",
      eventTicketId: "e2e-lead-ticket-used-001",
      scannedByUserId: "seed-user-org1-owner",
      method: "QR",
    },
  });
  await prisma.eventParticipant.upsert({
    where: { id: "e2e-participant-speaker-001" },
    update: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "SPEAKER", name: "E2E Speaker", title: "Conference Speaker", organization: "ExhibitTix Labs", isPublic: true, status: "ACTIVE", sortOrder: 1 },
    create: { id: "e2e-participant-speaker-001", eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "SPEAKER", name: "E2E Speaker", title: "Conference Speaker", organization: "ExhibitTix Labs", isPublic: true, status: "ACTIVE", sortOrder: 1 },
  });
  await prisma.eventParticipant.upsert({
    where: { id: "e2e-participant-custom-001" },
    update: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "CUSTOM", customType: "Guest", name: "E2E Participant", title: "Guest Participant", organization: "ExhibitTix Labs", isPublic: true, status: "ACTIVE", sortOrder: 3 },
    create: { id: "e2e-participant-custom-001", eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "CUSTOM", customType: "Guest", name: "E2E Participant", title: "Guest Participant", organization: "ExhibitTix Labs", isPublic: true, status: "ACTIVE", sortOrder: 3 },
  });
  await prisma.eventParticipant.upsert({
    where: { id: "e2e-participant-vendor-001" },
    update: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "VENDOR", name: "E2E Vendor", title: "Event Services", organization: "Vendor Corp", isPublic: true, status: "ACTIVE", sortOrder: 4 },
    create: { id: "e2e-participant-vendor-001", eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "VENDOR", name: "E2E Vendor", title: "Event Services", organization: "Vendor Corp", isPublic: true, status: "ACTIVE", sortOrder: 4 },
  });
  await prisma.eventParticipant.upsert({
    where: { id: "e2e-participant-partner-001" },
    update: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "PARTNER", name: "E2E Partner", title: "Strategic Partner", organization: "Partner Corp", isPublic: true, status: "ACTIVE", sortOrder: 5 },
    create: { id: "e2e-participant-partner-001", eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "PARTNER", name: "E2E Partner", title: "Strategic Partner", organization: "Partner Corp", isPublic: true, status: "ACTIVE", sortOrder: 5 },
  });
  await prisma.eventParticipant.upsert({
    where: { id: "e2e-participant-staff-001" },
    update: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "STAFF", name: "E2E Staff", title: "Event Coordinator", organization: "ExhibitTix Labs", isPublic: false, status: "ACTIVE", sortOrder: 6 },
    create: { id: "e2e-participant-staff-001", eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "STAFF", name: "E2E Staff", title: "Event Coordinator", organization: "ExhibitTix Labs", isPublic: false, status: "ACTIVE", sortOrder: 6 },
  });
  await prisma.eventParticipant.upsert({
    where: { id: "e2e-participant-sponsor-001" },
    update: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "SPONSOR", name: "E2E Sponsor", title: "Gold Sponsor", organization: "Sponsor Corp", isPublic: true, status: "ACTIVE", sortOrder: 2 },
    create: { id: "e2e-participant-sponsor-001", eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001", participantType: "SPONSOR", name: "E2E Sponsor", title: "Gold Sponsor", organization: "Sponsor Corp", isPublic: true, status: "ACTIVE", sortOrder: 2 },
  });
  await prisma.eventLead.deleteMany({ where: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001" } });
  console.log("Seeded universal lead capture fixtures");
}

main().then(seedUniversalLeadCapture)
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
