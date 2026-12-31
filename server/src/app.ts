import "./lib/plainValidation";
import { normalizePathForAlert, sendOpsAlert } from "./lib/opsAlert";
import "./lib/asyncErrors";
import { earlyAccessPublicRouter, earlyAccessAdminRouter } from "./routes/earlyAccess";
import homeSectionsRouter from "./routes/homeSections";
import weekendPlanRouter from "./routes/weekendPlan";
import { newsletterPublicRouter, newsletterAdminRouter } from "./routes/newsletter";
import "dotenv/config";
import express from "express";
import cors from "cors";
import path from "path";
import storageRouter from "./routes/storage";
import { assertProductionStorageConfig, isS3Storage } from "./lib/storage";
import { assertMalwareScanConfig } from "./lib/malwareScanner";
import { prisma } from "./lib/prisma";
import { createRequestId } from "./lib/requestId";
import { enforcePlatformMaintenanceMode } from "./middleware/platformMaintenanceMode";
import { buildErrorLog, loggedPath } from "./lib/errorLogging";
import { getMissingReadinessSchemaChecks } from "./lib/readinessSchema";
import authRouter from "./routes/auth";
import businessRouter from "./routes/business";
import organizerMembersRouter from "./routes/organizerMembers";
import exhibitorMembersRouter from "./routes/exhibitorMembers";
import exhibitionsRouter from "./routes/exhibitions";
import organizerAiRouter from "./routes/organizerAi";
import saleLineRouter, { organizerSaleLineRouter } from "./routes/saleLine";
import { exhibitorExpoPassRouter, expoPassRouter, organizerExpoPassRouter } from "./routes/expoPass";
import assistantRouter from "./routes/assistant";
import eventsRouter from "./routes/events";
import eventParticipantsRouter from "./routes/eventParticipants";
import eventParticipantMediaRouter, { publicParticipantMediaRouter, publicParticipantProfileRouter } from "./routes/eventParticipantMedia";
import eventParticipantDocumentsRouter from "./routes/eventParticipantDocuments";
import eventParticipantContactsRouter from "./routes/eventParticipantContacts";
import eventParticipantActivityRouter from "./routes/eventParticipantActivity";
import eventSpeakersRouter from "./routes/eventSpeakers";
import eventSponsorsRouter from "./routes/eventSponsors";
import eventVendorsRouter from "./routes/eventVendors";
import eventVendorSpecializationRouter from "./routes/eventVendorSpecialization";
import eventPartnersRouter from "./routes/eventPartners";
import eventPartnerSpecializationRouter from "./routes/eventPartnerSpecialization";
import eventStaffRouter from "./routes/eventStaff";
import eventStaffSpecializationRouter from "./routes/eventStaffSpecialization";
import eventSessionsRouter from "./routes/eventSessions";
import eventSponsorPackagesRouter from "./routes/eventSponsorPackages";
import eventSponsorProfileRouter from "./routes/eventSponsorProfile";
import eventCategoriesRouter from "./routes/eventCategories";
import platformCitiesRouter from "./routes/platformCities";
import publicCitiesRouter from "./routes/publicCities";
import publicExpoCalendarRouter from "./routes/publicExpoCalendar";
import platformExpoCalendarRouter from "./routes/platformExpoCalendar";
import publicEventQrRouter from "./routes/publicEventQr";
import publicLandingRouter from "./routes/publicLanding";
import eventCategoryReadRouter from "./routes/eventCategoryRead";
import { eventLanguageReadRouter, platformEventLanguagesRouter } from "./routes/eventLanguages";
import { eventFormatReadRouter, platformEventFormatsRouter } from "./routes/eventFormats";
import exhibitionContentRouter from "./routes/exhibitionContent";
import floorPlanLayoutRouter from "./routes/floorPlanLayout";
import bookingsRouter from "./routes/bookings";
import exhibitorParticipationsRouter from "./routes/exhibitorParticipations";
import eventExhibitorParticipationsRouter from "./routes/eventExhibitorParticipations";
import organizerPaymentsRouter from "./routes/organizerPayments";
import organizerPaymentAccountRouter from "./routes/organizerPaymentAccount";
import organizerPayoutsRouter from "./routes/organizerPayouts";
import paymentsRouter from "./routes/payments";
import paymentWebhooksRouter from "./routes/paymentWebhooks";
import payoutWebhooksRouter from "./routes/payoutWebhooks";
import documentsRouter from "./routes/documents";
import organizerLeadsRouter from "./routes/organizerLeads";
import eventLeadsRouter from "./routes/eventLeads";
import eventLeadCaptureContextsRouter from "./routes/eventLeadCaptureContexts";
import organizerAnalyticsRouter from "./routes/organizerAnalytics";
import organizerSubscriptionRouter from "./routes/organizerSubscription";
import organizerProfileRouter from "./routes/organizerProfile";
import organizerGalleryRouter from "./routes/organizerGallery";
import organizerPromotionsRouter from "./routes/organizerPromotions";
import organizerFeaturedRouter from "./routes/organizerFeatured";
import exhibitorFeaturedRouter from "./routes/exhibitorFeatured";
import platformBannersRouter from "./routes/platformBanners";
import platformFeaturedRouter from "./routes/platformFeatured";
import publicExhibitorDirectoryRouter from "./routes/publicExhibitorDirectory";
import publicLocationsRouter from "./routes/publicLocations";
import exhibitorFollowsRouter from "./routes/exhibitorFollows";
import organizerFollowsRouter from "./routes/organizerFollows";
import eventInterestsRouter from "./routes/eventInterests";
import exhibitionRoutesRouter from "./routes/exhibitionRoutes";
import savedExhibitionsRouter from "./routes/savedExhibitions";
import notificationsRouter from "./routes/notifications";
import notificationPushRouter from "./routes/notificationPush";
import platformRouter from "./routes/platform";
import publicRouter from "./routes/public";
import publicEventSessionsRouter from "./routes/publicEventSessions";
import publicEventSponsorsRouter from "./routes/publicEventSponsors";
import publicEventVendorsRouter from "./routes/publicEventVendors";
import publicEventPartnersRouter from "./routes/publicEventPartners";
import publicParticipantSessionsRouter from "./routes/publicParticipantSessions";
import pricingRouter from "./routes/pricing";
import onboardingRouter from "./routes/onboarding";
import registrationsRouter from "./routes/registrations";
import organizerRegistrationsRouter from "./routes/organizerRegistrations";
import { exhibitorStallShopRouter, publicStallShopRouter } from "./routes/stallShop";
import myExpoRouter from "./routes/myExpo";
import badgeDeskRouter, { organizerBadgeDeskRouter } from "./routes/badgeDesk";
import eventTicketsRouter from "./routes/eventTickets";
import savedHallsRouter from "./routes/savedHalls";
import seatGroupsRouter from "./routes/seatGroups";
import counterSalesRouter from "./routes/counterSales";
import eventCheckoutQuestionsRouter from "./routes/eventCheckoutQuestions";
import eventPromoCodesRouter from "./routes/eventPromoCodes";
import eventFeedbackRouter from "./routes/eventFeedback";
import publicEventFeedbackRouter from "./routes/publicEventFeedback";
import eventFeedbackMineRouter from "./routes/eventFeedbackMine";
import eventFeedbackReportsRouter from "./routes/eventFeedbackReports";
import eventTicketOrdersRouter from "./routes/eventTicketOrders";
import eventTicketReservationsRouter from "./routes/eventTicketReservations";
import eventTicketsIssuedRouter from "./routes/eventTicketsIssued";
import refundRequestsRouter from "./routes/refundRequests";
import eventSeriesRouter from "./routes/eventSeries";
import publicEventSeriesRouter from "./routes/publicEventSeries";
import eventTicketCheckInRouter from "./routes/eventTicketCheckIn";
import organizerEventAnalyticsRouter from "./routes/organizerEventAnalytics";
import personalizationRouter from "./routes/personalization";
import whatsappConsentRouter from "./routes/whatsappConsent";
import whatsappWebhookRouter from "./routes/whatsappWebhook";
import whatsappCampaignsRouter from "./routes/whatsappCampaigns";
import sitemapRouter from "./routes/sitemap";
import robotsRouter from "./routes/robots";
import sharePreviewRouter from "./routes/sharePreview";
import embedRouter from "./routes/embed";
import websiteEmbedRouter from "./routes/websiteEmbed";
import seoHealthRouter from "./routes/seoHealth";
import venuesRouter from "./routes/venues";
import venueZonesRouter from "./routes/venueZones";
import venueSpacesRouter from "./routes/venueSpaces";
import venueCapacityRouter from "./routes/venueCapacity";
import venueEntrancesRouter from "./routes/venueEntrances";
import venueParkingRouter from "./routes/venueParking";
import venueFacilitiesRouter from "./routes/venueFacilities";
import venueSeatingRouter from "./routes/venueSeating";
import venueAvailabilityMaintenanceRouter from "./routes/venueAvailabilityMaintenance";
import venueMapsRouter from "./routes/venueMaps";
import eventVenueAllocationsRouter from "./routes/eventVenueAllocations";
import dashboardsRouter from "./routes/dashboards";
import demoRequestsRouter from "./routes/demoRequests";
import contactRequestsRouter from "./routes/contactRequests";
import teamInvitationsRouter from "./routes/teamInvitations";
import authSessionsRouter from "./routes/authSessions";
import { dataRightsRouter, dataRequestsAdminRouter } from "./routes/dataRequests";
import customerSupportRouter from "./routes/customerSupport";
import eventReportsRouter from "./routes/eventReports";
import eventMessagesRouter from "./routes/eventMessages";
import emailUnsubscribeRouter from "./routes/emailUnsubscribe";
import eventTicketWaitlistRouter from "./routes/eventTicketWaitlist";
import eventSaleAlertsRouter from "./routes/eventSaleAlerts";
import appVersionRouter from "./routes/appVersion";

if (process.listenerCount("unhandledRejection") === 0) {
  process.on("unhandledRejection", (reason) => console.error("Unhandled promise rejection:", reason));
}

/** Where our own Android and iPhone apps say they come from. Nothing is let in by it: every request still needs the person's own token, and we set no cookies. */
const APP_ORIGINS = ["https://localhost", "capacitor://localhost"];
function getCorsOrigins(): string[] { return (process.env.CORS_ORIGINS ?? "").split(",").map((origin) => origin.trim()).filter(Boolean); }
assertProductionStorageConfig();
assertMalwareScanConfig();
if (process.env.NODE_ENV === "production" && getCorsOrigins().length === 0) throw new Error("CORS_ORIGINS must be configured in production");
export const app = express();
app.disable("x-powered-by");
app.set("trust proxy", process.env.TRUST_PROXY === "true" ? 1 : false);
app.use(cors({ origin: (origin, callback) => { const allowedOrigins = getCorsOrigins(); if (!origin || allowedOrigins.length === 0) return callback(null, true); return callback(null, allowedOrigins.includes(origin) || APP_ORIGINS.includes(origin)); }, methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key", "X-Exhibitor-Business-Id", "X-Mock-Signature", "X-Razorpay-Signature"], credentials: false, maxAge: 600 }));
app.use((_req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("X-Frame-Options", "DENY"); res.setHeader("Referrer-Policy", "no-referrer"); res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()"); res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"); if (process.env.NODE_ENV === "production") res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains"); next(); });
app.use((req, res, next) => { const requestId = createRequestId(); const startedAt = process.hrtime.bigint(); res.setHeader("X-Request-Id", requestId); res.on("finish", () => { const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000; console.log(JSON.stringify({ event: "http_request_completed", requestId, method: req.method, path: loggedPath(req.path), status: res.statusCode, durationMs: Math.round(durationMs * 100) / 100 })); }); next(); });
app.use("/api/webhooks/payments", express.raw({ type: "*/*", limit: "100kb" }), paymentWebhooksRouter);
app.use("/api/webhooks/payouts", express.raw({ type: "*/*", limit: "100kb" }), payoutWebhooksRouter);
app.use("/api/webhooks/whatsapp", express.raw({ type: "application/json", limit: "3mb" }), whatsappWebhookRouter);
app.use(express.json({ limit: "1mb" }));
// Enforce the persisted platform maintenance switch for API traffic while keeping
// health checks, authentication, and RBAC-protected platform administration available.
app.use(enforcePlatformMaintenanceMode);
if (!isS3Storage()) { app.use("/uploads/expo-record-photos", (_req, res) => res.status(404).json({ error: "Not found" })); app.use("/uploads/exhibitor-documents", (_req, res) => res.status(404).json({ error: "Not found" })); app.use("/uploads/participant-media-private", (_req, res) => res.status(404).json({ error: "Not found" })); app.use("/uploads/participant-documents", (_req, res) => res.status(404).json({ error: "Not found" })); app.use("/uploads", express.static(path.join(__dirname, "..", "uploads"), { fallthrough: true, setHeaders: (res) => res.setHeader("X-Content-Type-Options", "nosniff") })); }
app.use("/api/storage", storageRouter); app.use("/api/app-version", appVersionRouter); app.get("/api/health", (_req, res) => res.json({ ok: true })); app.get("/api/health/ready", async (_req, res) => { try { await prisma.$queryRaw`SELECT 1`; const schemaChecks = await prisma.$queryRaw<Array<{ exhibitionHalls: number; floorPlanHallId: number; organizerOnboardingActivation: number; plansTable: number }>>`
      SELECT
        EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'exhibition_halls'
        )::int AS "exhibitionHalls",
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'floor_plans' AND column_name = 'hallId'
        )::int AS "floorPlanHallId",
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'organizers' AND column_name = 'onboardingActivatedAt'
        )::int AS "organizerOnboardingActivation",
        EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'plans'
        )::int AS "plansTable"
    `; const missingSchema = getMissingReadinessSchemaChecks(schemaChecks[0]);
    const schemaReady = Object.values(missingSchema).every((missing) => !missing);
    if (!schemaReady) {
      return res.status(503).json({
        ok: false,
        database: "ready",
        schema: "outdated",
        missing: missingSchema,
      });
    }
    // New organizers are bootstrapped onto the Free plan, so it must exist.
    const freePlan = await prisma.plan.findUnique({ where: { id: "plan-free" }, select: { id: true } });
    if (!freePlan) {
      return res.status(503).json({
        ok: false,
        database: "ready",
        schema: "current",
        commercialSeed: "missing",
      });
    }
    res.status(200).json({ ok: true, database: "ready", schema: "current" }); } catch { res.status(503).json({ ok: false, database: "unavailable" }); } });
app.use("/api/support/customer", customerSupportRouter); app.use("/api/exhibitor-follows", exhibitorFollowsRouter); app.use("/api/stall-shop", publicStallShopRouter); app.use("/api/exhibitor/stall-shop", exhibitorStallShopRouter); app.use("/api/my-expo", myExpoRouter); app.use("/api/event-reports", eventReportsRouter); app.use("/api/event-messages", eventMessagesRouter); app.use("/api/event-ticket-waitlist", eventTicketWaitlistRouter); app.use("/api/event-sale-alerts", eventSaleAlertsRouter); app.use("/api/auth", authRouter); app.use("/api/auth", authSessionsRouter); app.use("/api/auth", dataRightsRouter); app.use("/api/team-invitations", teamInvitationsRouter); app.use("/api/whatsapp", whatsappConsentRouter); app.use("/api/organizer/whatsapp-campaigns", whatsappCampaignsRouter); app.use("/api/onboarding", onboardingRouter); app.use("/api/registrations", registrationsRouter); app.use("/api/organizer/registrations", organizerRegistrationsRouter); app.use("/api/organizer/event-tickets", eventTicketsRouter); app.use("/api/organizer/saved-halls", savedHallsRouter); app.use("/api/organizer/website-embed", websiteEmbedRouter); app.use("/api/organizer/expo-pass", organizerExpoPassRouter); app.use("/api/exhibitor/expo-pass", exhibitorExpoPassRouter); app.use("/api/expo-pass", expoPassRouter); app.use("/api/organizer/badge-desks", organizerBadgeDeskRouter); app.use("/api/badge-desk", badgeDeskRouter); app.use("/api/organizer/sale-line", organizerSaleLineRouter); app.use("/api/sale-line", saleLineRouter); app.use("/api/organizer/ai", organizerAiRouter); app.use("/api/assistant", assistantRouter); app.use("/api/organizer/counter-sales", counterSalesRouter); app.use("/api/organizer/event-promo-codes", eventPromoCodesRouter); app.use("/api/organizer/event-feedback", eventFeedbackRouter); app.use("/api/public", publicEventFeedbackRouter); app.use("/api/my-event-feedback", eventFeedbackMineRouter); app.use("/api/event-feedback-reports", eventFeedbackReportsRouter); app.use("/api/organizer/event-checkout-questions", eventCheckoutQuestionsRouter); app.use("/api/event-ticket-reservations", eventTicketReservationsRouter); app.use("/api/event-ticket-orders", eventTicketOrdersRouter); app.use("/api/event-tickets", eventTicketsIssuedRouter); app.use("/api/seat-groups", seatGroupsRouter); app.use("/api/refund-requests", refundRequestsRouter); app.use("/api/organizer/event-series", eventSeriesRouter); app.use("/api/event-interests", eventInterestsRouter); app.use("/api/exhibition-routes", exhibitionRoutesRouter); app.use("/api/public", publicEventSeriesRouter); app.use("/api/event-ticket-check-ins", eventTicketCheckInRouter); app.use("/api/organizer/event-analytics", organizerEventAnalyticsRouter); app.use("/api/personalization", personalizationRouter); app.use("/api/platform", seoHealthRouter); app.use("/api/business", businessRouter); app.use("/api/organizer-members", organizerMembersRouter); app.use("/api/venues", venuesRouter); app.use("/api/venue-zones", venueZonesRouter); app.use("/api/venue-spaces", venueSpacesRouter); app.use("/api/venue-capacity", venueCapacityRouter); app.use("/api/venue-entrances", venueEntrancesRouter); app.use("/api/venue-parking", venueParkingRouter); app.use("/api/venue-facilities", venueFacilitiesRouter); app.use("/api/venue-seating", venueSeatingRouter); app.use("/api/venue-availability-maintenance", venueAvailabilityMaintenanceRouter); app.use("/api/venue-maps", venueMapsRouter); app.use("/api/exhibitor-members", exhibitorMembersRouter); app.use("/api/exhibitions", exhibitionContentRouter); app.use("/api/exhibitions", floorPlanLayoutRouter); app.use("/api/exhibitions", exhibitionsRouter); app.use("/api/events", eventsRouter); app.use("/api/events", eventVenueAllocationsRouter); app.use("/api/events", eventParticipantsRouter);
app.use("/api/events", eventParticipantMediaRouter); app.use("/api/events", eventParticipantDocumentsRouter); app.use("/api/events", eventParticipantContactsRouter); app.use("/api/events", eventParticipantActivityRouter); app.use("/api/events", eventSpeakersRouter); app.use("/api/events", eventSponsorsRouter); app.use("/api/events", eventVendorsRouter);
app.use("/api/events", eventVendorSpecializationRouter); app.use("/api/events", eventPartnersRouter); app.use("/api/events", eventPartnerSpecializationRouter); app.use("/api/events", eventStaffRouter); app.use("/api/events", eventStaffSpecializationRouter); app.use("/api/events", eventSessionsRouter); app.use("/api/events", eventSponsorPackagesRouter); app.use("/api/events", eventSponsorProfileRouter); app.use("/api/event-categories", eventCategoryReadRouter); app.use("/api/platform/event-categories", eventCategoriesRouter); app.use("/api/event-languages", eventLanguageReadRouter); app.use("/api/platform/event-languages", platformEventLanguagesRouter); app.use("/api/event-formats", eventFormatReadRouter); app.use("/api/platform/event-formats", platformEventFormatsRouter); app.use("/api/platform/cities", platformCitiesRouter); app.use("/api/public", publicCitiesRouter); app.use("/api/platform/expo-calendar", platformExpoCalendarRouter); app.use("/api/public", publicExpoCalendarRouter); app.use("/api/public", publicLandingRouter); app.use("/api/public", publicEventQrRouter); app.use("/api/public/locations", publicLocationsRouter); app.use("/api/bookings", bookingsRouter); app.use("/api/exhibitor/participations", exhibitorParticipationsRouter); app.use("/api/event-exhibitor-participations", eventExhibitorParticipationsRouter); app.use("/api/organizer/payments", organizerPaymentsRouter); app.use("/api/organizer/payment-account", organizerPaymentAccountRouter); app.use("/api/organizer/payouts", organizerPayoutsRouter); app.use("/api/payments", paymentsRouter); app.use("/api/documents", documentsRouter); app.use("/api/organizer/leads", organizerLeadsRouter); app.use("/api/event-leads/capture-contexts", eventLeadCaptureContextsRouter); app.use("/api/event-leads", eventLeadsRouter); app.use("/api/organizer/analytics", organizerAnalyticsRouter); app.use("/api/dashboards", dashboardsRouter); app.use("/api/organizer/subscription", organizerSubscriptionRouter); app.use("/api/organizer/profile", organizerProfileRouter); app.use("/api/organizer/gallery", organizerGalleryRouter); app.use("/api/organizer/promotions", organizerPromotionsRouter); app.use("/api/organizer/featured", organizerFeaturedRouter); app.use("/api/exhibitor/featured", exhibitorFeaturedRouter); app.use("/api/platform/homepage-banners", platformBannersRouter); app.use("/api/platform/featured-listings", platformFeaturedRouter); app.use("/api/organizers", organizerFollowsRouter); app.use("/api/saved-exhibitions", savedExhibitionsRouter); app.use("/api/notifications", notificationsRouter); app.use("/api/notifications", notificationPushRouter); app.use("/api/platform", dataRequestsAdminRouter); app.use("/api/platform", platformRouter); app.use("/api/public", emailUnsubscribeRouter); app.use("/api/public", publicExhibitorDirectoryRouter); app.use("/api/public", publicRouter); app.use("/api/public", publicEventSessionsRouter); app.use("/api/public", publicEventSponsorsRouter);
app.use("/api/public", publicEventVendorsRouter); app.use("/api/public", publicEventPartnersRouter);
app.use("/api/public", publicParticipantMediaRouter); app.use("/api/public", publicParticipantProfileRouter); app.use("/api/public", publicParticipantSessionsRouter); app.use("/api/public", demoRequestsRouter); app.use("/api/public", contactRequestsRouter); app.use("/api/public", earlyAccessPublicRouter); app.use("/api/public", newsletterPublicRouter); app.use("/api/public", homeSectionsRouter); app.use("/api/public", weekendPlanRouter); app.use("/api/platform/newsletter", newsletterAdminRouter); app.use("/api/platform/early-access", earlyAccessAdminRouter); app.use("/api/pricing", pricingRouter); app.use("/", sitemapRouter); app.use("/", robotsRouter); app.use("/", sharePreviewRouter); app.use("/", embedRouter);
// Unknown API routes answer with JSON like every other API error, not Express's HTML page.
app.use((req, res, next) => (req.method !== "OPTIONS" && (req.path === "/api" || req.path.startsWith("/api/")) ? res.status(404).json({ error: "Not found" }) : next()));
app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => { const requestId = res.getHeader("X-Request-Id"); const status = err && typeof err === "object" && "status" in err && typeof (err as { status: unknown }).status === "number" ? (err as { status: number }).status : 500; const error = err instanceof Error ? err : new Error("Unknown application error"); console.error(JSON.stringify(buildErrorLog({ requestId: typeof requestId === "string" || typeof requestId === "number" ? requestId : null, method: req.method, path: loggedPath(req.path), status, errorName: error.name, errorMessage: error.message, stack: error.stack }, process.env.NODE_ENV === "production"))); if (status >= 500) { const routeLabel = `${req.method} ${normalizePathForAlert(loggedPath(req.path))}`; void sendOpsAlert({ kind: "api_5xx", key: `api_5xx:${routeLabel}`, summary: `API error (HTTP ${status}) on ${routeLabel}`, details: { requestId: typeof requestId === "string" || typeof requestId === "number" ? String(requestId) : null, status, errorName: error.name } }); } if (status >= 400 && status < 500) return res.status(status).json({ error: "Invalid request" }); res.status(500).json({ error: "Internal server error" }); });
