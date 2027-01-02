import { ScrollToTop } from "@/components/ScrollToTop";
import { SourceCapture } from "@/components/SourceCapture";
import { InstallPrompt } from "@/components/InstallPrompt";
import { EmailVerificationBanner } from "@/components/EmailVerificationBanner";
import { CookieNotice } from "@/components/CookieNotice";
import { AnalyticsRouteGuard } from "@/components/AnalyticsRouteGuard";
import { lazy, Suspense, type ReactNode } from "react";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import { CityProvider } from "@/hooks/useCityContext";
import { isLoadFailure } from "@/lib/loadFailure";
import { LoadBoundary } from "@/components/LoadBoundary";
import { ErrorState } from "@/components/ui/error-state";
import ProtectedRoute from "@/components/ProtectedRoute";
import { LoginRequired } from "@/components/auth/LoginRequired";
import ExhibitorRoute from "@/components/ExhibitorRoute";
import OrganizerRoute from "@/components/OrganizerRoute";
import PlatformRoute from "@/components/PlatformRoute";
const ExhibitorDashboardLayout = lazy(() => import("@/components/exhibitor/layout/DashboardLayout").then((m) => ({ default: m.DashboardLayout })));
const OrganizerDashboardLayout = lazy(() => import("@/components/organizer/layout/DashboardLayout").then((m) => ({ default: m.DashboardLayout })));
const EventWorkspaceLayout = lazy(() => import("@/components/organizer/exhibitions/EventWorkspaceLayout"));
const PlatformDashboardLayout = lazy(() => import("@/components/platform/layout/DashboardLayout").then((m) => ({ default: m.DashboardLayout })));
import { RouteSeoDefaults } from "@/components/SeoHead";
import { ThemeProvider } from "@/components/ThemeProvider";
import { NotInApp } from "@/components/app/NotInApp";
import { inApp } from "@/lib/nativeApp";
import { ConfirmProvider } from "@/components/ui/confirm-dialog";

const Index = lazy(() => import("./pages/Index"));
const EventDiscovery = lazy(() => import("./pages/EventDiscovery"));
const EventLanding = lazy(() => import("./pages/EventLanding"));
const EventDetail = lazy(() => import("./pages/EventDetail"));
const ParticipantPublicProfile = lazy(() => import("./pages/ParticipantPublicProfile"));
const EventRegistration = lazy(() => import("./pages/EventRegistration"));
const ChangeSeat = lazy(() => import("./pages/ChangeSeat"));
const SeatsTogether = lazy(() => import("./pages/SeatsTogether"));
const EventTicketCheckout = lazy(() => import("./pages/EventTicketCheckout"));
const EventExhibit = lazy(() => import("./pages/EventExhibit"));
const LegacyExhibitionRoute = lazy(() => import("./pages/LegacyExhibitionRoute"));
const OrganizerPublicProfile = lazy(() => import("./pages/OrganizerPublicProfile"));
const Notifications = lazy(() => import("./pages/Notifications"));
const LegacyBookingRoute = lazy(() => import("./pages/LegacyBookingRoute"));
const StallBookingFlow = lazy(() => import("./pages/StallBookingFlow"));
const AccountSettings = lazy(() => import("./pages/AccountSettings"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const MyInterests = lazy(() => import("./pages/MyInterests"));
const FollowingOrganizers = lazy(() => import("./pages/FollowingOrganizers"));
const AccountSupport = lazy(() => import("./pages/AccountSupport"));
const MyTickets = lazy(() => import("./pages/MyTickets"));
const TicketDetail = lazy(() => import("./pages/TicketDetail"));
const ExpoPassPage = lazy(() => import("./pages/ExpoPassPage"));
const StampPage = lazy(() => import("./pages/StampPage"));
const EventTicketDetail = lazy(() => import("./pages/EventTicketDetail"));
const TicketInvoicePage = lazy(() => import("./pages/TicketInvoicePage"));
const ForExhibitors = lazy(() => import("./pages/ForExhibitors"));
const Organizers = lazy(() => import("./pages/Organizers"));
const OrganizerDirectory = lazy(() => import("./pages/OrganizerDirectory"));
const OrganizerDemo = lazy(() => import("./pages/OrganizerDemo"));
const Pricing = lazy(() => import("./pages/Pricing"));

const ExhibitorOverview = lazy(() => import("./pages/exhibitor/Dashboard"));
const ExhibitorKycVerification = lazy(() => import("./pages/exhibitor/kyc/KycVerification"));
const ExhibitorDiscover = lazy(() => import("./pages/exhibitor/discover/DiscoverExhibitions"));
const ExhibitorDiscoverDetail = lazy(() => import("./pages/exhibitor/discover/ExhibitionDetail"));
const MyBusiness = lazy(() => import("./pages/exhibitor/business/MyBusiness"));
const CompanyProfile = lazy(() => import("./pages/exhibitor/business/CompanyProfile"));
const BankTax = lazy(() => import("./pages/exhibitor/business/BankTax"));
const TeamRoles = lazy(() => import("./pages/exhibitor/business/TeamRoles"));
const MyParticipations = lazy(() => import("./pages/exhibitor/participations/MyParticipations"));
const MyEventApplications = lazy(() => import("./pages/exhibitor/participations/MyEventApplications"));
const UniversalEventExhibitorApplications = lazy(() => import("./pages/organizer/events/UniversalEventExhibitorApplications"));
const PaymentHistory = lazy(() => import("./pages/exhibitor/participations/PaymentHistory"));
const BoothDesigner = lazy(() => import("./pages/exhibitor/participations/BoothDesigner"));
const BookingConfirmed = lazy(() => import("./pages/exhibitor/participations/BookingConfirmed"));
const PlanInvoicePage = lazy(() => import("./pages/PlanInvoicePage"));
const StallInvoicePage = lazy(() => import("./pages/exhibitor/participations/StallInvoicePage"));
const Documents = lazy(() => import("./pages/exhibitor/documents/Documents"));
const Leads = lazy(() => import("./pages/exhibitor/leads/Leads"));
const EventLeadDetail = lazy(() => import("./pages/exhibitor/leads/EventLeadDetail"));
const ExhibitorExpoPass = lazy(() => import("./pages/exhibitor/leads/ExhibitorExpoPass"));
const UniversalLeadCapture = lazy(() => import("./pages/exhibitor/leads/UniversalLeadCapture"));
const CreateExhibition = lazy(() => import("./pages/exhibitor/exhibitions/CreateExhibition"));
const Sales = lazy(() => import("./pages/exhibitor/sales/Sales"));
const Tickets = lazy(() => import("./pages/exhibitor/tickets/Tickets"));
const Stalls = lazy(() => import("./pages/exhibitor/stalls/Stalls"));
const Analytics = lazy(() => import("./pages/exhibitor/analytics/Analytics"));
const ExhibitorSettings = lazy(() => import("./pages/exhibitor/settings/Settings"));
const CustomerSupport = lazy(() => import("./pages/shared/CustomerSupport"));

const OrganizerDashboard = lazy(() => import("./pages/organizer/Dashboard"));
const OrganizerExhibitionsList = lazy(() => import("./pages/organizer/exhibitions/ExhibitionsList"));
const OrganizerRegistrations = lazy(() => import("./pages/organizer/registrations/Registrations"));
const OrganizerCreateExhibition = lazy(() => import("./pages/organizer/exhibitions/CreateExhibition"));
const OrganizerEventsList = lazy(() => import("./pages/organizer/events/EventsList"));
const OrganizerCreateEvent = lazy(() => import("./pages/organizer/events/CreateEvent"));
const OrganizerEditEvent = lazy(() => import("./pages/organizer/events/EditEvent"));
const UniversalEventOverview = lazy(() => import("./pages/organizer/events/UniversalEventOverview"));
const UniversalEventParticipants = lazy(() => import("./pages/organizer/events/UniversalEventParticipants"));
const UniversalEventSchedule = lazy(() => import("./pages/organizer/events/UniversalEventSchedule"));
const EventVenueAllocations = lazy(() => import("./pages/organizer/events/EventVenueAllocations"));
const UniversalEventTickets = lazy(() => import("./pages/organizer/events/UniversalEventTickets"));
const UniversalEventFeedback = lazy(() => import("./pages/organizer/events/UniversalEventFeedback"));
const EventOverview = lazy(() => import("./pages/organizer/exhibitions/workspace/Overview"));
const EventDetails = lazy(() => import("./pages/organizer/exhibitions/workspace/Details"));
const EventContent = lazy(() => import("./pages/organizer/exhibitions/workspace/Content"));
const EventApplications = lazy(() => import("./pages/organizer/exhibitions/workspace/Applications"));
const EventFloorPlan = lazy(() => import("./pages/organizer/exhibitions/workspace/FloorPlan"));
const EventExhibitors = lazy(() => import("./pages/organizer/exhibitions/workspace/Exhibitors"));
const EventStalls = lazy(() => import("./pages/organizer/exhibitions/workspace/Stalls"));
const EventParticipants = lazy(() => import("./pages/organizer/exhibitions/workspace/Participants"));
const EventTickets = lazy(() => import("./pages/organizer/exhibitions/workspace/Tickets"));
const EventAttendees = lazy(() => import("./pages/organizer/exhibitions/workspace/Attendees"));
const OrganizerExhibitors = lazy(() => import("./pages/organizer/exhibitors/Exhibitors"));
const OrganizerStalls = lazy(() => import("./pages/organizer/stalls/Stalls"));
const OrganizerTickets = lazy(() => import("./pages/organizer/tickets/Tickets"));
const OrganizerTeam = lazy(() => import("./pages/organizer/team/Team"));
const OrganizerPublicProfileSettings = lazy(() => import("./pages/organizer/profile/PublicProfile"));
const OrganizerGallery = lazy(() => import("./pages/organizer/gallery/Gallery"));
const OrganizerPromotions = lazy(() => import("./pages/organizer/promotions/Promotions"));
const PlatformHomepageBanners = lazy(() => import("./pages/platform/banners/HomepageBanners"));
const PlatformFeaturedListings = lazy(() => import("./pages/platform/FeaturedListings"));
const OrganizerCounter = lazy(() => import("./pages/organizer/counter/Counter"));
const OrganizerLiveHall = lazy(() => import("./pages/organizer/checkin/LiveHall"));
const OrganizerScanner = lazy(() => import("./pages/organizer/checkin/Scanner"));
const OrganizerLeadAnalytics = lazy(() => import("./pages/organizer/leads/Analytics"));
const OrganizerLeads = lazy(() => import("./pages/organizer/leads/Leads"));
const OrganizerLeadDetail = lazy(() => import("./pages/organizer/leads/LeadDetail"));
const OrganizerVisitors = lazy(() => import("./pages/organizer/visitors/Visitors"));
const OrganizerPayments = lazy(() => import("./pages/organizer/payments/Payments"));
const OrganizerAskEvent = lazy(() => import("./pages/organizer/analytics/AskEvent"));
const OrganizerEventAnalytics = lazy(() => import("./pages/organizer/analytics/EventAnalytics"));
const OrganizerMarketing = lazy(() => import("./pages/organizer/Marketing"));
const OrganizerVenues = lazy(() => import("./pages/organizer/venues/VenueManagement"));
const OrganizerSettings = lazy(() => import("./pages/organizer/settings/Settings"));
const OrganizerPlanManagement = lazy(() => import("./pages/organizer/PlanManagement"));

const PlatformDashboard = lazy(() => import("./pages/platform/Dashboard"));
const PlatformOrganizers = lazy(() => import("./pages/platform/organizers/Organizers"));
const PlatformOrganizerDetail = lazy(() => import("./pages/platform/organizers/OrganizerDetail"));
const PlatformExhibitions = lazy(() => import("./pages/platform/Exhibitions"));
const PlatformEventCategories = lazy(() => import("./pages/platform/EventCategories"));
const PlatformEventLanguages = lazy(() => import("./pages/platform/EventLanguages"));
const PlatformEventFormats = lazy(() => import("./pages/platform/EventFormats"));
const ExpoCalendar = lazy(() => import("./pages/ExpoCalendar"));
const Assistant = lazy(() => import("./pages/Assistant"));
const ExpoListing = lazy(() => import("./pages/ExpoListing"));
const PlatformExpoCalendar = lazy(() => import("./pages/platform/ExpoCalendar"));
const PlatformCities = lazy(() => import("./pages/platform/Cities"));
const PlatformExhibitionDetail = lazy(() => import("./pages/platform/exhibitions/ExhibitionDetail"));
const PlatformExhibitors = lazy(() => import("./pages/platform/Exhibitors"));
const PlatformEventReviews = lazy(() => import("./pages/platform/EventReviews"));
const PlatformCommentReports = lazy(() => import("./pages/platform/CommentReports"));
const PlatformKycReviewQueue = lazy(() => import("./pages/platform/KycReviewQueue"));
const PlatformExhibitorDetail = lazy(() => import("./pages/platform/exhibitors/ExhibitorDetail"));
const PlatformUsers = lazy(() => import("./pages/platform/users/Users"));
const PlatformUserDetail = lazy(() => import("./pages/platform/users/UserDetail"));
const PlatformVisitors = lazy(() => import("./pages/platform/Visitors"));
const PlatformVisitorDetail = lazy(() => import("./pages/platform/visitors/VisitorDetail"));
const PlatformPayments = lazy(() => import("./pages/platform/Payments"));
const PlatformLookup = lazy(() => import("./pages/platform/Lookup"));
const PlatformBroadcasts = lazy(() => import("./pages/platform/Broadcasts"));
const PlatformNotificationLog = lazy(() => import("./pages/platform/NotificationLog"));
const PlatformVenues = lazy(() => import("./pages/platform/Venues"));
const PlatformSitePages = lazy(() => import("./pages/platform/SitePages"));
const PlatformEarlyAccess = lazy(() => import("./pages/platform/EarlyAccess"));
const PlatformNewsletter = lazy(() => import("./pages/platform/Newsletter"));
const PlatformEvents = lazy(() => import("./pages/platform/Events"));
const PlatformAdministrators = lazy(() => import("./pages/platform/Administrators"));
const PlatformMoneyProblems = lazy(() => import("./pages/platform/MoneyProblems"));
const PlatformPayouts = lazy(() => import("./pages/platform/Payouts"));
const PlatformAuditLogs = lazy(() => import("./pages/platform/AuditLogs"));
const PlatformSubscriptions = lazy(() => import("./pages/platform/Subscriptions"));
const PlatformReports = lazy(() => import("./pages/platform/Reports"));
const PlatformSupport = lazy(() => import("./pages/platform/Support"));
const PlatformDataRequests = lazy(() => import("./pages/platform/DataRequests"));
const PlatformPlanPurchases = lazy(() => import("./pages/platform/PlanPurchases"));
const PlatformPlans = lazy(() => import("./pages/platform/Plans"));
const PlatformPricing = lazy(() => import("./pages/platform/Pricing"));
const PlatformSettings = lazy(() => import("./pages/platform/Settings"));

const Auth = lazy(() => import("./pages/Auth"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Unsubscribe = lazy(() => import("./pages/Unsubscribe"));
const EventFeedbackPage = lazy(() => import("./pages/EventFeedbackPage"));
const TeamInvitationAccept = lazy(() => import("./pages/TeamInvitationAccept"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const AboutUs = lazy(() => import("./pages/AboutUs"));
const ContactUs = lazy(() => import("./pages/ContactUs"));
const HelpCenter = lazy(() => import("./pages/HelpCenter"));
const HowTicketBookingWorks = lazy(() => import("./pages/HowTicketBookingWorks"));
const HowExhibitionsWork = lazy(() => import("./pages/HowExhibitionsWork"));
const RefundPolicy = lazy(() => import("./pages/RefundPolicy"));
const TermsOfService = lazy(() => import("./pages/TermsOfService"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const Grievance = lazy(() => import("./pages/Grievance"));
const HelpArticlePage = lazy(() => import("./pages/HelpArticle"));
const WeekendPlan = lazy(() => import("./pages/WeekendPlan"));
const NewsletterUnsubscribe = lazy(() => import("./pages/NewsletterUnsubscribe"));
const Changelog = lazy(() => import("./pages/Changelog"));
const InviteOrganizers = lazy(() => import("./pages/InviteOrganizers"));
const Integrations = lazy(() => import("./pages/Integrations"));
const ExhibitorDirectory = lazy(() => import("./pages/ExhibitorDirectory"));
const ExhibitorProfile = lazy(() => import("./pages/ExhibitorProfile"));
const Guides = lazy(() => import("./pages/Guides"));
const GuideArticle = lazy(() => import("./pages/GuideArticle"));
const MyExpo = lazy(() => import("./pages/MyExpo"));
const StallShop = lazy(() => import("./pages/StallShop"));
const StallOrder = lazy(() => import("./pages/StallOrder"));
const StallOrders = lazy(() => import("./pages/exhibitor/stall-orders/StallOrders"));
const BadgeDesk = lazy(() => import("./pages/BadgeDesk"));
const AppShell = lazy(() => import("@/components/app/AppShell"));
const NotFound = lazy(() => import("./pages/NotFound"));

// The app also asks while the phone has no internet: tickets and hall maps are answered from the phone itself.
const queryClient = new QueryClient(inApp ? { defaultOptions: { queries: { networkMode: "always" }, mutations: { networkMode: "always" } } } : undefined);

function RouteFallback() {
  return <div className="min-h-[40vh] flex items-center justify-center text-sm text-muted-foreground" role="status" aria-live="polite">Loading page…</div>;
}

/** A page that could not be loaded says so, and going to another page (or back) works. */
function PageBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <LoadBoundary
      resetKey={pathname}
      fallback={(error) => (
        <main className="container mx-auto px-4">
          {isLoadFailure(error)
            ? <ErrorState centered title="This page could not be opened" description="Check your internet connection and try again, or go back." onRetry={() => window.location.reload()} />
            : <ErrorState centered description="This page ran into a problem. Try again, or go back." onRetry={() => window.location.reload()} />}
        </main>
      )}
    >
      {children}
    </LoadBoundary>
  );
}

/** Visitors stand in front of a badge desk one after the other: nothing there asks a question that is not about their badge. */
function OutsideBadgeDesk({ children }: { children: ReactNode }) {
  return useLocation().pathname === "/badge-desk" ? null : <>{children}</>;
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <ThemeProvider attribute="class" defaultTheme="light" storageKey="exhibittix-theme">
      <CityProvider>
        <TooltipProvider>
          <ConfirmProvider>
          <Sonner />
          <BrowserRouter>
            <RouteSeoDefaults />
            <ScrollToTop />
            <OutsideBadgeDesk><EmailVerificationBanner /></OutsideBadgeDesk>
            <SourceCapture />
            {inApp ? (
              <OutsideBadgeDesk><Suspense fallback={null}><AppShell /></Suspense></OutsideBadgeDesk>
            ) : (
              <OutsideBadgeDesk>
                <InstallPrompt />
                <CookieNotice />
              </OutsideBadgeDesk>
            )}
            <AnalyticsRouteGuard>
            <PageBoundary>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<Index />} />
                {/* 001E: Universal Event discovery is now the canonical public listing.
                    Keep /exhibitions as a compatibility URL so existing bookmarks,
                    homepage links, and indexed URLs continue to resolve without
                    keeping the legacy Exhibition listing as a separate read model. */}
                <Route path="/events" element={<EventDiscovery />} />
                <Route path="/events/in/:citySlug" element={<EventLanding />} />
                <Route path="/events/in/:citySlug/:categorySlug" element={<EventLanding />} />
                <Route path="/events/category/:categorySlug" element={<EventLanding />} />
                <Route path="/exhibitions" element={<EventDiscovery />} />
                <Route path="/event/:id" element={<EventDetail />} />
                <Route path="/event/:id/participants/:participantId" element={<ParticipantPublicProfile />} />
                <Route path="/event/:id/register" element={<LoginRequired action="register for this event"><EventRegistration /></LoginRequired>} />
                <Route path="/event/:id/exhibit" element={<EventExhibit />} />
                <Route path="/event/:id/tickets" element={<LoginRequired action="buy tickets"><EventTicketCheckout /></LoginRequired>} />
                <Route path="/stall/order/:orderId" element={<StallOrder />} />
                <Route path="/stall/:token" element={<StallShop />} />
                <Route path="/badge-desk" element={<BadgeDesk />} />
                <Route path="/discover" element={<Navigate to="/exhibitions" replace />} />
                <Route path="/exhibition/:id" element={<LegacyExhibitionRoute />} />
                <Route path="/exhibition/:id/exhibit" element={<LegacyExhibitionRoute />} />
                <Route path="/organizers/:slug" element={<OrganizerPublicProfile />} />
                <Route path="/notifications" element={<ProtectedRoute><Notifications /></ProtectedRoute>} />
                <Route path="/team-invitations/accept" element={<TeamInvitationAccept />} />
                <Route path="/onboarding" element={<ProtectedRoute><Onboarding /></ProtectedRoute>} />
                {/* Standalone required-profile step. Deliberately outside every Organizer/Exhibitor shell so a not-yet-onboarded organizer never sees the admin layout. */}
                <Route path="/onboarding/organization-profile" element={<Navigate to="/onboarding?step=0" replace />} />
                <Route path="/book/:id" element={<LegacyBookingRoute />} />
                <Route path="/book-stall/:id" element={<StallBookingFlow />} />
                <Route path="/saved-events" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
                <Route path="/interested" element={<ProtectedRoute><MyInterests /></ProtectedRoute>} />
                <Route path="/following" element={<ProtectedRoute><FollowingOrganizers /></ProtectedRoute>} />
                <Route path="/account/support" element={<ProtectedRoute><AccountSupport /></ProtectedRoute>} />
                {/* Backward-compatible alias for existing bookmarks/links. A visitor starts on their tickets. */}
                <Route path="/dashboard" element={<Navigate to="/my-tickets" replace />} />
                {/* Public "become an organizer" entry: any signed-in user, no dashboard shell. POST /api/exhibitions bootstraps their organizer on first use. */}
                <Route path="/host/exhibitions/new" element={<ProtectedRoute><CreateExhibition /></ProtectedRoute>} />
                <Route path="/account/settings" element={<ProtectedRoute><AccountSettings /></ProtectedRoute>} />
                <Route path="/my-expo/:eventId" element={<ProtectedRoute><MyExpo /></ProtectedRoute>} />
                <Route path="/expo-pass/:eventId" element={<ProtectedRoute><ExpoPassPage /></ProtectedRoute>} />
                <Route path="/stamp/:token" element={<LoginRequired action="get your stamp"><StampPage /></LoginRequired>} />
                <Route path="/my-tickets" element={<ProtectedRoute><MyTickets /></ProtectedRoute>} />
                <Route path="/my-tickets/:ticketId" element={<ProtectedRoute><TicketDetail /></ProtectedRoute>} />
                <Route path="/my-tickets/event/:ticketId" element={<ProtectedRoute><EventTicketDetail /></ProtectedRoute>} />
                <Route path="/my-tickets/event/:ticketId/seat" element={<ProtectedRoute><ChangeSeat /></ProtectedRoute>} />
                <Route path="/together/:token" element={<SeatsTogether />} />
                <Route path="/my-tickets/orders/:orderId/invoice" element={<ProtectedRoute><TicketInvoicePage /></ProtectedRoute>} />
                <Route path="/exhibitors" element={<ForExhibitors />} />
                <Route path="/organizers" element={<Organizers />} />
                <Route path="/find-organizers" element={<OrganizerDirectory />} />
                <Route path="/organizer-demo" element={<OrganizerDemo />} />
                <Route path="/pricing" element={inApp ? <NotInApp what="Plans" /> : <Pricing />} />

                {/* Printable invoice: guarded like the dashboard but rendered without its chrome so "Save as PDF" captures only the document. */}
                <Route path="/organizer/plan/:organizerId/purchases/:purchaseId/invoice" element={<OrganizerRoute><PlanInvoicePage /></OrganizerRoute>} />
                <Route path="/exhibitor-dashboard/participations/:id/invoice" element={<ExhibitorRoute><StallInvoicePage /></ExhibitorRoute>} />

                <Route element={<ExhibitorRoute><ExhibitorDashboardLayout /></ExhibitorRoute>}>
                  <Route path="/exhibitor-dashboard" element={<ExhibitorOverview />} />
                  <Route path="/exhibitor-dashboard/discover" element={<ExhibitorDiscover />} />
                  <Route path="/exhibitor-dashboard/discover/:eventId" element={<ExhibitorDiscoverDetail />} />
                  <Route path="/exhibitor-dashboard/business" element={<MyBusiness />} />
                  <Route path="/exhibitor-dashboard/business/profile" element={<CompanyProfile />} />
                  <Route path="/exhibitor-dashboard/business/bank" element={<BankTax />} />
                  <Route path="/exhibitor-dashboard/business/team" element={<TeamRoles />} />
                  <Route path="/exhibitor-dashboard/participations" element={<MyParticipations />} />
                  <Route path="/exhibitor-dashboard/event-applications" element={<MyEventApplications />} />
                  <Route path="/exhibitor-dashboard/participations/:id/payments" element={<PaymentHistory />} />
                  <Route path="/exhibitor-dashboard/participations/:id/confirmed" element={<BookingConfirmed />} />
                  <Route path="/exhibitor-dashboard/participations/:id/booth" element={<BoothDesigner />} />
                  <Route path="/exhibitor-dashboard/kyc" element={<ExhibitorKycVerification />} />
                  <Route path="/exhibitor-dashboard/documents" element={<Documents />} />
                  <Route path="/exhibitor-dashboard/leads" element={<Leads />} />
                  {/* Leads open as event-<id>; an older lead link (no prefix) lands on the list. */}
                  <Route path="/exhibitor-dashboard/leads/expo-pass" element={<ExhibitorExpoPass />} />
                  <Route path="/exhibitor-dashboard/leads/:id" element={<EventLeadDetail />} />
                  <Route path="/exhibitor-dashboard/leads/capture" element={<UniversalLeadCapture />} />
                  {/* Both listed the same things as My bookings and Leads; old links land there. */}
                  <Route path="/exhibitor-dashboard/exhibitions" element={<Navigate to="/exhibitor-dashboard/participations" replace />} />
                  <Route path="/exhibitor-dashboard/exhibitions/new" element={<CreateExhibition />} />
                  <Route path="/exhibitor-dashboard/sales" element={<Sales />} />
                  <Route path="/exhibitor-dashboard/tickets" element={<Tickets />} />
                  <Route path="/exhibitor-dashboard/stall-orders" element={<StallOrders />} />
                  <Route path="/exhibitor-dashboard/stalls" element={<Stalls />} />
                  <Route path="/exhibitor-dashboard/attendees" element={<Navigate to="/exhibitor-dashboard/leads" replace />} />
                  <Route path="/exhibitor-dashboard/scanner" element={<Navigate to="/exhibitor-dashboard/leads/capture" replace />} />
                  <Route path="/exhibitor-dashboard/analytics" element={<Analytics />} />
                  <Route path="/exhibitor-dashboard/settings" element={<ExhibitorSettings />} />
                  <Route path="/exhibitor-dashboard/support" element={<CustomerSupport workspaceType="exhibitor" />} />
                </Route>

                <Route element={<OrganizerRoute><OrganizerDashboardLayout /></OrganizerRoute>}>
                  <Route path="/organizer" element={<OrganizerDashboard />} />
                  <Route path="/organizer/events" element={<OrganizerEventsList />} />
                  <Route path="/organizer/venues" element={<OrganizerVenues />} />
                  <Route path="/organizer/events/new" element={<OrganizerCreateEvent />} />
                  <Route path="/organizer/events/:id" element={<UniversalEventOverview />} />
                  <Route path="/organizer/events/:id/edit" element={<OrganizerEditEvent />} />
                  <Route path="/organizer/events/:id/participants" element={<UniversalEventParticipants />} />
                  <Route path="/organizer/events/:id/schedule" element={<UniversalEventSchedule />} />
                  <Route path="/organizer/events/:id/exhibitor-applications" element={<UniversalEventExhibitorApplications />} />
                  <Route path="/organizer/events/:id/venue" element={<EventVenueAllocations />} />
                  <Route path="/organizer/events/:id/tickets" element={<UniversalEventTickets />} />
                  <Route path="/organizer/events/:id/feedback" element={<UniversalEventFeedback />} />
                  <Route path="/organizer/exhibitions" element={<OrganizerExhibitionsList />} />
                  <Route path="/organizer/exhibitions/new" element={<OrganizerCreateExhibition />} />
                  <Route path="/organizer/exhibitions/:id" element={<EventWorkspaceLayout />}>
                    <Route index element={<Navigate to="overview" replace />} />
                    <Route path="overview" element={<EventOverview />} />
                    <Route path="details" element={<EventDetails />} />
                    <Route path="content" element={<EventContent />} />
                    <Route path="applications" element={<EventApplications />} />
                    <Route path="floor-plan" element={<EventFloorPlan />} />
                    <Route path="stalls" element={<EventStalls />} />
                    <Route path="exhibitors" element={<EventExhibitors />} />
                    <Route path="participants" element={<EventParticipants />} />
                    <Route path="tickets" element={<EventTickets />} />
                    <Route path="attendees" element={<EventAttendees />} />
                  </Route>
                  <Route path="/organizer/exhibitors" element={<OrganizerExhibitors />} />
                  <Route path="/organizer/stalls" element={<OrganizerStalls />} />
                  <Route path="/organizer/registrations" element={<OrganizerRegistrations />} />
                  <Route path="/organizer/visitors" element={<OrganizerVisitors />} />
                  <Route path="/organizer/tickets" element={<OrganizerTickets />} />
                  <Route path="/organizer/counter" element={<OrganizerCounter />} />
                  <Route path="/organizer/checkin" element={<OrganizerScanner />} />
                  <Route path="/organizer/checkin/hall" element={<OrganizerLiveHall />} />
                  <Route path="/organizer/leads" element={<OrganizerLeads />} />
                  <Route path="/organizer/leads/analytics" element={<OrganizerLeadAnalytics />} />
                  {/* Leads open at /event/:id; older links to a lead by its old id land on the list. */}
                  <Route path="/organizer/leads/:id" element={<Navigate to="/organizer/leads" replace />} />
                  <Route path="/organizer/leads/event/:id" element={<OrganizerLeadDetail />} />
                  <Route path="/organizer/marketing" element={<OrganizerMarketing />} />
                  <Route path="/organizer/payments" element={<OrganizerPayments />} />
                  <Route path="/organizer/analytics" element={<Navigate to="/organizer/event-analytics" replace />} />
                  <Route path="/organizer/event-analytics" element={<OrganizerEventAnalytics />} />
                  <Route path="/organizer/ask" element={<OrganizerAskEvent />} />
                  <Route path="/organizer/team" element={<OrganizerTeam />} />
                  <Route path="/organizer/profile" element={<OrganizerPublicProfileSettings />} />
                  <Route path="/organizer/gallery" element={<OrganizerGallery />} />
                  <Route path="/organizer/promotions" element={inApp ? <NotInApp what="Featured places" /> : <OrganizerPromotions />} />
                  <Route path="/organizer/settings" element={<OrganizerSettings />} />
                  <Route path="/organizer/support" element={<CustomerSupport workspaceType="organizer" />} />
                  <Route path="/organizer/plan" element={inApp ? <NotInApp what="Plans" /> : <OrganizerPlanManagement />} />
                </Route>

                <Route element={<PlatformRoute><PlatformDashboardLayout /></PlatformRoute>}>
                  <Route path="/platform" element={<PlatformDashboard />} />
                  <Route path="/platform/organizers" element={<PlatformOrganizers />} />
                  <Route path="/platform/organizers/:id" element={<PlatformOrganizerDetail />} />
                  <Route path="/platform/events" element={<PlatformEvents />} />
                  <Route path="/platform/lookup" element={<PlatformLookup />} />
                  <Route path="/platform/broadcasts" element={<PlatformBroadcasts />} />
                  <Route path="/platform/notification-log" element={<PlatformNotificationLog />} />
                  <Route path="/platform/venues" element={<PlatformVenues />} />
                  <Route path="/platform/site-pages" element={<PlatformSitePages />} />
                  <Route path="/platform/early-access" element={<PlatformEarlyAccess />} />
                  <Route path="/platform/newsletter" element={<PlatformNewsletter />} />
                  <Route path="/platform/exhibitions" element={<PlatformExhibitions />} />
                  <Route path="/platform/event-categories" element={<PlatformEventCategories />} />
                  <Route path="/platform/event-languages" element={<PlatformEventLanguages />} />
                  <Route path="/platform/event-formats" element={<PlatformEventFormats />} />
                  <Route path="/platform/expo-calendar" element={<PlatformExpoCalendar />} />
                  <Route path="/platform/cities" element={<PlatformCities />} />
                  <Route path="/platform/banners" element={<PlatformHomepageBanners />} />
                  <Route path="/platform/featured" element={<PlatformFeaturedListings />} />
                  <Route path="/platform/exhibitions/:id" element={<PlatformExhibitionDetail />} />
                  <Route path="/platform/exhibitors" element={<PlatformExhibitors />} />
                  <Route path="/platform/event-reviews" element={<PlatformEventReviews />} />
                  <Route path="/platform/comment-reports" element={<PlatformCommentReports />} />
                  <Route path="/platform/exhibitors/kyc-review" element={<PlatformKycReviewQueue />} />
                  <Route path="/platform/exhibitors/:id" element={<PlatformExhibitorDetail />} />
                  <Route path="/platform/users" element={<PlatformUsers />} />
                  <Route path="/platform/users/:id" element={<PlatformUserDetail />} />
                  <Route path="/platform/visitors" element={<PlatformVisitors />} />
                  <Route path="/platform/visitors/:id" element={<PlatformVisitorDetail />} />
                  <Route path="/platform/payments" element={<PlatformPayments />} />
                  <Route path="/platform/money" element={<PlatformMoneyProblems />} />
                  <Route path="/platform/payouts" element={<PlatformPayouts />} />
                  <Route path="/platform/audit-logs" element={<PlatformAuditLogs />} />
                  <Route path="/platform/subscriptions" element={<PlatformSubscriptions />} />
                  <Route path="/platform/reports" element={<PlatformReports />} />
                  <Route path="/platform/support" element={<PlatformSupport />} />
                  <Route path="/platform/data-requests" element={<PlatformDataRequests />} />
                  <Route path="/platform/purchases" element={<PlatformPlanPurchases />} />
                  <Route path="/platform/plans" element={<PlatformPlans />} />
                  <Route path="/platform/pricing" element={<PlatformPricing />} />
                  <Route path="/platform/admins" element={<PlatformAdministrators />} />
                  <Route path="/platform/settings" element={<PlatformSettings />} />
                </Route>

                <Route path="/auth" element={<Auth />} />
                {/* Addresses people type from habit land on the sign-in page instead of a 404. */}
                <Route path="/login" element={<Navigate to="/auth" replace />} />
                <Route path="/signin" element={<Navigate to="/auth" replace />} />
                <Route path="/signup" element={<Navigate to="/auth?tab=signup" replace />} />
                <Route path="/register" element={<Navigate to="/auth?tab=signup" replace />} />
                <Route path="/forgot-password" element={<ForgotPassword />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/unsubscribe" element={<Unsubscribe />} />
                <Route path="/feedback/:token" element={<EventFeedbackPage />} />
                <Route path="/weekend-plan/:action" element={<WeekendPlan />} />
                <Route path="/newsletter/unsubscribe" element={<NewsletterUnsubscribe />} />
                <Route path="/about" element={<AboutUs />} />
                <Route path="/contact" element={<ContactUs />} />
                <Route path="/help" element={<HelpCenter />} />
                <Route path="/help/:slug" element={<HelpArticlePage />} />
                <Route path="/how-booking-works" element={<HowTicketBookingWorks />} />
                <Route path="/how-exhibitions-work" element={<HowExhibitionsWork />} />
                <Route path="/refund-policy" element={<RefundPolicy />} />
                <Route path="/terms" element={<TermsOfService />} />
                <Route path="/privacy" element={<PrivacyPolicy />} />
                <Route path="/grievance" element={<Grievance />} />
                <Route path="/changelog" element={<Changelog />} />
                <Route path="/invite" element={<InviteOrganizers />} />
                <Route path="/integrations" element={<Integrations />} />
                <Route path="/expo-calendar" element={<ExpoCalendar />} />
                <Route path="/assistant" element={<Assistant />} />
                <Route path="/expo-calendar/:slug" element={<ExpoListing />} />
                <Route path="/exhibitor-directory" element={<ExhibitorDirectory />} />
                <Route path="/exhibitor-directory/:id" element={<ExhibitorProfile />} />
                <Route path="/guides" element={<Guides />} />
                <Route path="/guides/:slug" element={<GuideArticle />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
            </PageBoundary>
            </AnalyticsRouteGuard>
          </BrowserRouter>
          </ConfirmProvider>
        </TooltipProvider>
      </CityProvider>
      </ThemeProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
