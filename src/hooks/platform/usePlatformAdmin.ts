import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { fetchAllPages } from "@/lib/fetchAllPages";

export interface PlatformPeriodMetric {
  current: number;
  previous: number;
  changePct: number | null;
}

export interface PlatformAttentionItem {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  context: string;
  timestamp: string;
  actionLabel: string;
  actionHref: string;
}

export interface PlatformTopExhibition {
  id: string;
  name: string;
  status: string;
  organizerName: string;
  startDate: string | null;
  exhibitors: number;
  visitors: number;
  revenue: number;
}

export interface PlatformTopOrganizer {
  id: string;
  name: string;
  suspended: boolean;
  exhibitions: number;
  exhibitors: number;
  visitors: number;
  revenue: number;
}

export interface PlatformDashboardMetrics {
  range: { from: string; to: string; granularity: "day" | "week" | "month" };
  kpis: {
    revenue: PlatformPeriodMetric;
    grossRevenue: PlatformPeriodMetric;
    refunds: PlatformPeriodMetric;
    netRevenue: PlatformPeriodMetric;
    platformEarnings: PlatformPeriodMetric;
    transactions: PlatformPeriodMetric;
    activeExhibitions: { current: number; startingSoon: number };
    organizers: { total: number; active: number };
    exhibitors: { total: number; newInPeriod: number };
    visitors: PlatformPeriodMetric;
  };
  revenueSeries: { date: string; revenue: number; transactions: number }[];
  activityBreakdown: { newOrganizers: number; newExhibitions: number; newExhibitors: number; newVisitors: number };
  exhibitionBreakdown: { status: string; count: number }[];
  topExhibitions: PlatformTopExhibition[];
  topOrganizers: PlatformTopOrganizer[];
  subscriptions: {
    active: number;
    trialing: number;
    expiringSoon: number;
    expired: number;
    cancelled: number;
    noPlan: number;
  };
  attention: PlatformAttentionItem[];
  recentActivity: {
    id: string;
    action: string;
    entityType: string;
    entityId: string | null;
    actorUserId: string | null;
    actorEmail: string | null;
    createdAt: string;
  }[];
}

export interface PlatformDashboardFilters {
  from: string;
  to: string;
  granularity: "day" | "week" | "month";
}

export function usePlatformDashboard(filters: PlatformDashboardFilters) {
  const params = new URLSearchParams({ from: filters.from, to: filters.to, granularity: filters.granularity });
  return useQuery({
    queryKey: ["platform-dashboard", filters],
    queryFn: () => api.get<PlatformDashboardMetrics>(`/api/platform/dashboard?${params.toString()}`),
  });
}

export interface PlatformOrganizer {
  id: string;
  name: string;
  businessType?: string | null;
  address?: string | null;
  gst?: string | null;
  pan?: string | null;
  website?: string | null;
  kycStatus: "pending" | "verified";
  bankVerified: boolean;
  suspended: boolean;
  suspendedReason: string | null;
  suspendedAt: string | null;
  createdAt: string;
  _count: { exhibitions: number; memberships: number };
  contact?: { name: string | null; email: string | null; phone: string | null };
  exhibitorsCount?: number;
  visitorsCount?: number;
  ticketRevenue?: number;
  stallRevenue?: number;
  subscription?: { status: string; planName: string } | null;
  lastActive?: string | null;
}

export interface PlatformOrganizerFilters {
  search?: string;
  suspended?: boolean;
  kycStatus?: "pending" | "verified";
  subscriptionStatus?: string;
  page?: number;
  limit?: number;
}

export function usePlatformOrganizers(filters: PlatformOrganizerFilters = {}) {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.suspended !== undefined) params.set("suspended", String(filters.suspended));
  if (filters.kycStatus) params.set("kycStatus", filters.kycStatus);
  if (filters.subscriptionStatus) params.set("subscriptionStatus", filters.subscriptionStatus);
  const qs = params.toString();

  return useQuery({
    queryKey: ["platform-organizers", filters],
    queryFn: () => api.get<{ organizers: PlatformOrganizer[] }>(`/api/platform/organizers${qs ? `?${qs}` : ""}`).then((r) => r.organizers),
  });
}

export interface PlatformOrganizerPage {
  organizers: PlatformOrganizer[];
  total: number;
  page: number;
  pageSize: number;
}

export function usePlatformOrganizersPage(filters: PlatformOrganizerFilters & { page?: number; limit?: number } = {}) {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.suspended !== undefined) params.set("suspended", String(filters.suspended));
  if (filters.kycStatus) params.set("kycStatus", filters.kycStatus);
  if (filters.subscriptionStatus) params.set("subscriptionStatus", filters.subscriptionStatus);
  params.set("page", String(filters.page ?? 1));
  params.set("limit", String(filters.limit ?? 25));
  return useQuery({
    queryKey: ["platform-organizers-page", filters],
    queryFn: () => api.get<PlatformOrganizerPage>(`/api/platform/organizers?${params.toString()}`),
  });
}

export function usePlatformOrganizer(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-organizer", id],
    queryFn: () => api.get<{ organizer: PlatformOrganizer }>(`/api/platform/organizers/${id}`).then((r) => r.organizer),
    enabled: !!id,
  });
}

export function useSuspendOrganizer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, suspended, reason }: { id: string; suspended: boolean; reason?: string }) =>
      api.patch<{ organizer: PlatformOrganizer }>(`/api/platform/organizers/${id}/suspend`, { suspended, reason }).then((r) => r.organizer),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-organizers"] });
      queryClient.invalidateQueries({ queryKey: ["platform-organizer"] });
    },
  });
}

export function useUpdateOrganizerProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; name?: string; businessType?: string | null; address?: string | null; gst?: string | null; pan?: string | null; website?: string | null }) =>
      api.patch<{ organizer: PlatformOrganizer }>(`/api/platform/organizers/${id}`, data).then((r) => r.organizer),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-organizers"] });
      queryClient.invalidateQueries({ queryKey: ["platform-organizer"] });
    },
  });
}

export function useSetOrganizerKyc() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, verified, reason }: { id: string; verified: boolean; reason: string }) =>
      api.patch<{ organizer: PlatformOrganizer }>(`/api/platform/organizers/${id}/kyc`, { verified, reason }).then((r) => r.organizer),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-organizers"] });
      queryClient.invalidateQueries({ queryKey: ["platform-organizer"] });
    },
  });
}

export function usePlatformOrganizerExhibitors(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-organizer-exhibitors", id],
    queryFn: () => api.get<{ participations: unknown[] }>(`/api/platform/organizers/${id}/exhibitors`).then((r) => r.participations),
    enabled: !!id,
  });
}

export function usePlatformOrganizerPayments(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-organizer-payments", id],
    queryFn: () => api.get<{ payments: unknown[] }>(`/api/platform/organizers/${id}/payments`).then((r) => r.payments),
    enabled: !!id,
  });
}

export function usePlatformOrganizerExhibitions(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-organizer-exhibitions", id],
    queryFn: () => api.get<{ exhibitions: unknown[] }>(`/api/platform/organizers/${id}/exhibitions`).then((r) => r.exhibitions),
    enabled: !!id,
  });
}

export interface PlatformOrganizerUsage {
  exhibitionsCount: number;
  activeExhibitionsCount: number;
  teamMemberCount: number;
  ticketBookingsCount: number;
  stallBookingsCount: number;
  ticketRevenue: number;
}

export function usePlatformOrganizerUsage(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-organizer-usage", id],
    queryFn: () => api.get<PlatformOrganizerUsage>(`/api/platform/organizers/${id}/usage`),
    enabled: !!id,
  });
}

export function usePlatformOrganizerTeam(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-organizer-team", id],
    queryFn: () => api.get<{ members: unknown[] }>(`/api/platform/organizers/${id}/team`).then((r) => r.members),
    enabled: !!id,
  });
}

export interface PlatformPlan {
  id: string;
  code: string;
  name: string;
  billingInterval: "monthly" | "yearly" | "one_time" | "custom";
  price: string | number;
  currency: string;
  active: boolean;
  eventLimit: number | null;
  visitorLimit: number | null;
  exhibitorLimit: number | null;
  stallLimit: number | null;
  teamMemberLimit: number | null;
}

export interface PlatformSubscription {
  id: string;
  organizerId: string;
  planId: string;
  plan: PlatformPlan;
  status: "trialing" | "active" | "cancelled" | "expired" | "inactive";
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformEntitlementUsage {
  resource: "exhibition" | "exhibitor" | "visitor" | "stall" | "team_member";
  currentUsage: number;
  limit: number | null;
}

export interface PlatformSubscriptionResponse {
  subscription: PlatformSubscription | null;
  usage: PlatformEntitlementUsage[] | null;
  trialConsumed: boolean | null;
}

export function usePlatformOrganizerSubscription(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-organizer-subscription", id],
    queryFn: () => api.get<PlatformSubscriptionResponse>(`/api/platform/organizers/${id}/subscription`),
    enabled: !!id,
  });
}

export function usePlatformPlans() {
  return useQuery({
    queryKey: ["platform-plans"],
    queryFn: () => api.get<{ plans: PlatformPlan[] }>("/api/platform/plans").then((r) => r.plans),
  });
}

/** Administrative only — never collects payment (Razorpay remains deferred). See docs/PHASE_20B_SUBSCRIPTION_LIFECYCLE_REPORT.md. */
export function useActivateSubscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ organizerId, currentPeriodStart, currentPeriodEnd }: { organizerId: string; currentPeriodStart?: string; currentPeriodEnd?: string }) =>
      api
        .post<{ subscription: PlatformSubscription }>(`/api/platform/organizers/${organizerId}/subscription/activate`, { currentPeriodStart, currentPeriodEnd })
        .then((r) => r.subscription),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-organizer-subscription", variables.organizerId] });
    },
  });
}

export function useCancelSubscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ organizerId }: { organizerId: string }) =>
      api.post<{ subscription: PlatformSubscription }>(`/api/platform/organizers/${organizerId}/subscription/cancel`, {}).then((r) => r.subscription),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-organizer-subscription", variables.organizerId] });
    },
  });
}

export function useExpireSubscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ organizerId }: { organizerId: string }) =>
      api.post<{ subscription: PlatformSubscription }>(`/api/platform/organizers/${organizerId}/subscription/expire`, {}).then((r) => r.subscription),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-organizer-subscription", variables.organizerId] });
    },
  });
}

export function useChangeSubscriptionPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ organizerId, planId }: { organizerId: string; planId: string }) =>
      api.patch<{ subscription: PlatformSubscription }>(`/api/platform/organizers/${organizerId}/subscription/plan`, { planId }).then((r) => r.subscription),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-organizer-subscription", variables.organizerId] });
    },
  });
}

export interface PlatformAuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorUserId: string | null;
  actorUser: { id: string; email: string; fullName: string | null } | null;
  metadata: unknown;
  createdAt: string;
}

export function usePlatformOrganizerAudit(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-organizer-audit", id],
    queryFn: () => api.get<{ logs: PlatformAuditLog[] }>(`/api/platform/organizers/${id}/audit`).then((r) => r.logs),
    enabled: !!id,
  });
}

// -------- Exhibitions --------

export interface PlatformExhibitionListItem {
  id: string;
  eventId: string | null;
  name: string;
  city: string | null;
  venue: string | null;
  startDate: string | null;
  endDate: string | null;
  status: string;
  createdAt: string;
  organizer: { id: string; name: string };
  totalStalls: number;
  bookedStalls: number;
  availableStalls: number;
  exhibitorsCount: number;
  visitorsCount: number;
  ticketsSold: number;
  ticketRevenue: number;
  stallRevenue: number;
}

export interface PlatformExhibitionFilters {
  search?: string;
  organizerId?: string;
  city?: string;
  status?: string;
}

function toQuery(filters: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function usePlatformExhibitions(filters: PlatformExhibitionFilters = {}) {
  return useQuery({
    queryKey: ["platform-exhibitions", filters],
    queryFn: () =>
      api
        .get<{ exhibitions: PlatformExhibitionListItem[] }>(`/api/platform/exhibitions${toQuery(filters as Record<string, string | undefined>)}`)
        .then((r) => r.exhibitions),
  });
}

export interface PlatformExhibitionDetail {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  venue: string | null;
  address: string | null;
  city: string | null;
  startDate: string | null;
  endDate: string | null;
  status: string;
  visibility: string;
  createdAt: string;
  updatedAt: string;
  organizer: { id: string; name: string };
  totalStalls: number;
  bookedStalls: number;
  availableStalls: number;
  exhibitorsCount: number;
  ticketsSold: number;
  totalRevenue: number;
  /** Set while a super admin has the event on hold. */
  hold?: { heldAt: string; reason: string | null } | null;
  canHold?: boolean;
}

export function usePlatformExhibition(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibition", id],
    queryFn: () => api.get<{ exhibition: PlatformExhibitionDetail }>(`/api/platform/exhibitions/${id}`).then((r) => r.exhibition),
    enabled: !!id,
  });
}

/** Takes an exhibition's event off sale (or lifts that) without cancelling or refunding. */
export function useExhibitionHold() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hold, text }: { id: string; hold: boolean; text: string }) =>
      api.post(`/api/platform/exhibitions/${id}/${hold ? "hold" : "release"}`, hold ? { reason: text } : text ? { note: text } : {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-exhibition"] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitions"] });
    },
  });
}

export interface PlatformStall {
  id: string;
  code: string | null;
  stallType: string | null;
  size: string | null;
  price: string | number;
  status: "available" | "reserved" | "sold";
  exhibitionExhibitorId: string | null;
  exhibitionExhibitor: { id: string; business: { id: string; companyName: string | null } } | null;
  bookings: { paymentStatus: string }[];
}

export function usePlatformExhibitionStalls(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibition-stalls", exhibitionId],
    queryFn: () => api.get<{ stalls: PlatformStall[] }>(`/api/platform/exhibitions/${exhibitionId}/stalls`).then((r) => r.stalls),
    enabled: !!exhibitionId,
  });
}

export function useAdminStallAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      exhibitionId,
      stallId,
      ...data
    }: {
      exhibitionId: string;
      stallId: string;
      action?: "assign" | "release";
      exhibitionExhibitorId?: string;
      stallType?: string | null;
      size?: string | null;
      price?: number;
    }) => api.patch<{ stall: PlatformStall }>(`/api/platform/exhibitions/${exhibitionId}/stalls/${stallId}`, data).then((r) => r.stall),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-exhibition-stalls", variables.exhibitionId] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibition", variables.exhibitionId] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibition-exhibitors", variables.exhibitionId] });
    },
  });
}

export interface PlatformExhibitionTicket {
  id: string;
  name: string;
  price: number;
  quantity: number;
  visible: boolean;
  sold: number;
  remaining: number;
  checkedIn: number;
  revenue: number;
}

export function usePlatformExhibitionTickets(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibition-tickets", exhibitionId],
    queryFn: () => api.get<{ tickets: PlatformExhibitionTicket[] }>(`/api/platform/exhibitions/${exhibitionId}/tickets`).then((r) => r.tickets),
    enabled: !!exhibitionId,
  });
}

export function useUpdateExhibitionTicket() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      exhibitionId,
      ticketTypeId,
      ...data
    }: {
      exhibitionId: string;
      ticketTypeId: string;
      name?: string;
      price?: number;
      quantity?: number;
      visible?: boolean;
    }) => api.patch<{ ticket: PlatformExhibitionTicket }>(`/api/platform/exhibitions/${exhibitionId}/tickets/${ticketTypeId}`, data).then((r) => r.ticket),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-exhibition-tickets", variables.exhibitionId] });
    },
  });
}

export function usePlatformExhibitionExhibitors(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibition-exhibitors", exhibitionId],
    queryFn: () => api.get<{ participations: unknown[] }>(`/api/platform/exhibitions/${exhibitionId}/exhibitors`).then((r) => r.participations),
    enabled: !!exhibitionId,
  });
}

export function usePlatformExhibitionVisitors(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibition-visitors", exhibitionId],
    queryFn: () => api.get<{ visitors: unknown[] }>(`/api/platform/exhibitions/${exhibitionId}/visitors`).then((r) => r.visitors),
    enabled: !!exhibitionId,
  });
}

export function usePlatformExhibitionPayments(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibition-payments", exhibitionId],
    queryFn: () => api.get<{ payments: unknown[] }>(`/api/platform/exhibitions/${exhibitionId}/payments`).then((r) => r.payments),
    enabled: !!exhibitionId,
  });
}

export function usePlatformExhibitionAnalytics(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibition-analytics", exhibitionId],
    queryFn: () => api.get(`/api/platform/exhibitions/${exhibitionId}/analytics`),
    enabled: !!exhibitionId,
  });
}

// -------- Exhibitors --------

export interface PlatformExhibitorListItem {
  id: string;
  companyName: string | null;
  businessType: string | null;
  kycStatus: "pending" | "verified";
  suspended: boolean;
  createdAt: string;
  owner: { id: string; fullName: string | null; email: string; phone: string | null };
  participationsCount: number;
  stallsBooked: number;
  totalPaid: number;
  outstandingAmount: number;
}

export interface PlatformExhibitorFilters {
  search?: string;
  kycStatus?: "pending" | "verified";
  suspended?: boolean;
  category?: string;
  exhibitionId?: string;
  page?: number;
  pageSize?: number;
}

export interface PlatformExhibitorsPage {
  exhibitors: PlatformExhibitorListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** One page of exhibitor businesses (newest first) with the total; filters and paging run on the server. */
export function usePlatformExhibitorsPage(filters: PlatformExhibitorFilters = {}) {
  const params = new URLSearchParams();
  if (filters.page && filters.page > 1) params.set("page", String(filters.page));
  if (filters.pageSize) params.set("pageSize", String(filters.pageSize));
  if (filters.search) params.set("search", filters.search);
  if (filters.kycStatus) params.set("kycStatus", filters.kycStatus);
  if (filters.suspended !== undefined) params.set("suspended", String(filters.suspended));
  if (filters.category) params.set("category", filters.category);
  if (filters.exhibitionId) params.set("exhibitionId", filters.exhibitionId);
  const qs = params.toString();
  return useQuery({
    queryKey: ["platform-exhibitors", filters],
    queryFn: () => api.get<PlatformExhibitorsPage>(`/api/platform/exhibitors${qs ? `?${qs}` : ""}`),
    placeholderData: (previous) => previous,
  });
}

export interface PlatformExhibitorDetail {
  id: string;
  companyName: string | null;
  businessType: string | null;
  address: string | null;
  gst: string | null;
  pan: string | null;
  registrationNumber?: string | null;
  website: string | null;
  products?: string | null;
  taxCategory: string | null;
  invoicePreference: string | null;
  kycStatus: "pending" | "verified";
  kycWorkflowStatus: "pending" | "submitted" | "under_review" | "verified" | "resubmission_required";
  suspended: boolean;
  suspendedReason: string | null;
  suspendedAt: string | null;
  createdAt: string;
  owner: { id: string; fullName: string | null; email: string; phone: string | null };
  _count: { participations: number };
}



export interface PlatformKycQueueBusiness {
  id: string;
  companyName: string | null;
  kycWorkflowStatus: "submitted" | "under_review" | "resubmission_required" | "verified";
  createdAt: string;
  owner: { id: string; fullName: string | null; email: string };
  documents: { id: string; name: string; category: string; reviewStatus: string; submittedAt: string | null; reviewedAt: string | null }[];
}
export function usePlatformKycReviewQueue(filters: { search?: string; status?: string; page?: number; limit?: number } = {}) {
  const params = new URLSearchParams();
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  if (filters.status) params.set("status", filters.status);
  params.set("page", String(filters.page ?? 1));
  params.set("limit", String(filters.limit ?? 25));
  return useQuery({
    queryKey: ["platform-kyc-review-queue", filters],
    queryFn: () => api.get<{ businesses: PlatformKycQueueBusiness[]; total: number; page: number; pageSize: number }>(`/api/platform/exhibitors/review-queue?${params.toString()}`),
  });
}

export interface PlatformKycDocument {
  id: string;
  exhibitorBusinessId: string;
  name: string;
  category: "gst_certificate" | "pan_card" | "business_registration" | "identity_proof" | "authorization_letter" | "bank_proof";
  reviewStatus: "not_submitted" | "pending_review" | "approved" | "rejected" | "not_required";
  rejectionReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
  reviewedByUser: { id: string; fullName: string | null; email: string } | null;
}

export function usePlatformExhibitorKycDocuments(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibitor-kyc-documents", id],
    queryFn: () => api.get<{ business: { id: string; companyName: string | null; kycWorkflowStatus: PlatformExhibitorDetail["kycWorkflowStatus"]; documents: PlatformKycDocument[] } }>(`/api/platform/exhibitors/${id}/kyc-documents`).then((r) => r.business),
    enabled: !!id,
  });
}


export function useStartExhibitorKycReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (exhibitorId: string) => api.post(`/api/platform/exhibitors/${exhibitorId}/kyc/start-review`, {}),
    onSuccess: (_data, exhibitorId) => {
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitor-kyc-documents", exhibitorId] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitor", exhibitorId] });
      queryClient.invalidateQueries({ queryKey: ["platform-kyc-review-queue"] });
    },
  });
}

export function useReviewExhibitorKycDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ exhibitorId, documentId, decision, reason }: { exhibitorId: string; documentId: string; decision: "approve" | "reject"; reason?: string }) =>
      api.patch(`/api/platform/exhibitors/${exhibitorId}/kyc-documents/${documentId}/review`, { decision, ...(reason ? { reason } : {}) }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitor-kyc-documents", variables.exhibitorId] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitor", variables.exhibitorId] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitors"] });
    },
  });
}

export function usePlatformExhibitor(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibitor", id],
    queryFn: () => api.get<{ exhibitor: PlatformExhibitorDetail }>(`/api/platform/exhibitors/${id}`).then((r) => r.exhibitor),
    enabled: !!id,
  });
}

export function useUpdateExhibitorProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & Record<string, string | null | undefined>) =>
      api.patch<{ exhibitor: PlatformExhibitorDetail }>(`/api/platform/exhibitors/${id}`, data).then((r) => r.exhibitor),
    onSuccess: (_d, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitors"] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitor", variables.id] });
    },
  });
}

export function useSetExhibitorKyc() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, verified }: { id: string; verified: boolean }) =>
      api.patch<{ exhibitor: PlatformExhibitorDetail }>(`/api/platform/exhibitors/${id}/kyc`, { verified }).then((r) => r.exhibitor),
    onSuccess: (_d, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitors"] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitor", variables.id] });
    },
  });
}

export function useSuspendExhibitor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, suspended, reason }: { id: string; suspended: boolean; reason?: string }) =>
      api.patch<{ exhibitor: PlatformExhibitorDetail }>(`/api/platform/exhibitors/${id}/suspend`, { suspended, reason }).then((r) => r.exhibitor),
    onSuccess: (_d, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitors"] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitor", variables.id] });
    },
  });
}

export function usePlatformExhibitorExhibitions(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibitor-exhibitions", id],
    queryFn: () => api.get<{ participations: unknown[] }>(`/api/platform/exhibitors/${id}/exhibitions`).then((r) => r.participations),
    enabled: !!id,
  });
}

export function usePlatformExhibitorPayments(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibitor-payments", id],
    queryFn: () => api.get<{ payments: unknown[] }>(`/api/platform/exhibitors/${id}/payments`).then((r) => r.payments),
    enabled: !!id,
  });
}

/** A lead an exhibitor captured; status is lower-cased, and the exhibition (or event) name sits under exhibitionExhibitor. */
export interface PlatformExhibitorLead {
  id: string;
  visitorName: string | null;
  visitorEmail: string | null;
  status: string;
  capturedAt: string;
  exhibitionExhibitor: { exhibition: { id: string; name: string } };
}

export function usePlatformExhibitorLeads(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibitor-leads", id],
    queryFn: () => api.get<{ leads: PlatformExhibitorLead[] }>(`/api/platform/exhibitors/${id}/leads`).then((r) => r.leads),
    enabled: !!id,
  });
}

export function usePlatformExhibitorAudit(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-exhibitor-audit", id],
    queryFn: () => api.get<{ logs: PlatformAuditLog[] }>(`/api/platform/exhibitors/${id}/audit`).then((r) => r.logs),
    enabled: !!id,
  });
}

// -------- Visitors --------

export interface PlatformVisitorListItem {
  id: string;
  fullName: string | null;
  email: string;
  phone: string | null;
  suspended: boolean;
  createdAt: string;
  ticketsCount: number;
  exhibitionsCount: number;
  lastPurchase: string | null;
  checkInsCount: number;
  totalSpent: number;
}

export interface PlatformVisitorsPage {
  visitors: PlatformVisitorListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** One page of visitors (newest first) with the total; filters and paging run on the server. */
export function usePlatformVisitorsPage(filters: { search?: string; suspended?: boolean; page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.suspended !== undefined) params.set("suspended", String(filters.suspended));
  if (filters.page && filters.page > 1) params.set("page", String(filters.page));
  if (filters.pageSize) params.set("pageSize", String(filters.pageSize));
  const qs = params.toString();
  return useQuery({
    queryKey: ["platform-visitors", filters],
    queryFn: () => api.get<PlatformVisitorsPage>(`/api/platform/visitors${qs ? `?${qs}` : ""}`),
    placeholderData: (previous) => previous,
  });
}

export interface PlatformVisitorDetail {
  id: string;
  fullName: string | null;
  email: string;
  phone: string | null;
  suspended: boolean;
  suspendedReason: string | null;
  suspendedAt: string | null;
  createdAt: string;
  ticketsCount: number;
  checkInsCount: number;
  totalSpent: number;
  exhibitionsCount: number;
}

export function usePlatformVisitor(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-visitor", id],
    queryFn: () => api.get<{ visitor: PlatformVisitorDetail }>(`/api/platform/visitors/${id}`).then((r) => r.visitor),
    enabled: !!id,
  });
}

export function useSuspendVisitor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, suspended, reason }: { id: string; suspended: boolean; reason?: string }) =>
      api.patch<{ visitor: { id: string; suspended: boolean } }>(`/api/platform/visitors/${id}/suspend`, { suspended, reason }).then((r) => r.visitor),
    onSuccess: (_d, variables) => {
      queryClient.invalidateQueries({ queryKey: ["platform-visitors"] });
      queryClient.invalidateQueries({ queryKey: ["platform-visitor", variables.id] });
    },
  });
}

export function usePlatformVisitorTickets(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-visitor-tickets", id],
    queryFn: () => api.get<{ purchases: unknown[] }>(`/api/platform/visitors/${id}/tickets`).then((r) => r.purchases),
    enabled: !!id,
  });
}

export function usePlatformVisitorPayments(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-visitor-payments", id],
    queryFn: () => api.get<{ payments: unknown[] }>(`/api/platform/visitors/${id}/payments`).then((r) => r.payments),
    enabled: !!id,
  });
}

export function usePlatformVisitorCheckIns(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-visitor-checkins", id],
    queryFn: () => api.get<{ checkIns: unknown[] }>(`/api/platform/visitors/${id}/checkins`).then((r) => r.checkIns),
    enabled: !!id,
  });
}

export function usePlatformVisitorAudit(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-visitor-audit", id],
    queryFn: () => api.get<{ logs: PlatformAuditLog[] }>(`/api/platform/visitors/${id}/audit`).then((r) => r.logs),
    enabled: !!id,
  });
}

export interface PlatformReportSummary {
  payments: { total: number; paid: number; pending: number; failed: number; refunded: number; cancelled: number };
  organizers: { total: number; active: number; suspended: number; newInPeriod: number };
  exhibitors: { total: number; verified: number; pending: number; newInPeriod: number };
  visitors: { total: number; newInPeriod: number; tickets: number };
  activity: { total: number; byArea: { area: string; count: number }[] };
}

/** Report counts for a period, counted on the server over every row (GET /api/platform/reports/summary). */
export function usePlatformReportSummary(range: { from: string; to: string }) {
  const qs = new URLSearchParams(range).toString();
  return useQuery({
    queryKey: ["platform-report-summary", range],
    queryFn: () => api.get<PlatformReportSummary>(`/api/platform/reports/summary?${qs}`),
  });
}

export function usePlatformPayments(status?: string) {
  return useQuery({
    queryKey: ["platform-payments", status],
    queryFn: () => api.get<{ payments: unknown[] }>(`/api/platform/payments${status ? `?status=${status}` : ""}`).then((r) => r.payments),
  });
}

export interface PlatformPaymentFilters {
  status?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface PlatformPaymentsPage<T = unknown> {
  payments: T[];
  total: number;
  page: number;
  pageSize: number;
}

function paymentQuery(filters: PlatformPaymentFilters) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== "") params.set(k, String(v));
  });
  const qs = params.toString();
  return `/api/platform/payments${qs ? `?${qs}` : ""}`;
}

/** Paginated, searchable payments list for the admin Payments screen. */
export function usePlatformPaymentsPage<T = unknown>(filters: PlatformPaymentFilters) {
  return useQuery({
    queryKey: ["platform-payments-page", filters],
    queryFn: () => api.get<PlatformPaymentsPage<T>>(paymentQuery(filters)),
    placeholderData: (previous) => previous,
  });
}

/** Fetches every page matching the filters (capped) for CSV export. */
export async function fetchAllPlatformPayments<T = unknown>(filters: Omit<PlatformPaymentFilters, "page" | "pageSize">, cap = 5000): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; rows.length < cap; page++) {
    const res = await api.get<PlatformPaymentsPage<T>>(paymentQuery({ ...filters, page, pageSize: 500 }));
    rows.push(...res.payments);
    if (rows.length >= res.total || res.payments.length === 0) break;
  }
  return rows.slice(0, cap);
}

export interface PlatformAuditLogsPage {
  logs: PlatformAuditLog[];
  total: number;
  page: number;
  pageSize: number;
}

/** One page of audit events, newest first, with the total. `action` and `entityType` match part of a name. */
export function usePlatformAuditLogs(filters: { action?: string; entityType?: string; actorUserId?: string; from?: string; to?: string; page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== "" && !(k === "page" && v === 1)) params.set(k, String(v));
  });
  const qs = params.toString();
  return useQuery({
    queryKey: ["platform-audit-logs", filters],
    queryFn: () => api.get<PlatformAuditLogsPage>(`/api/platform/audit-logs${qs ? `?${qs}` : ""}`),
    placeholderData: (previous) => previous,
  });
}

// -------- Cross-organizer subscriptions --------

export interface PlatformSubscriptionRow {
  organizerId: string;
  organizerName: string;
  suspended: boolean;
  subscription: PlatformSubscription | null;
  usage: PlatformEntitlementUsage[] | null;
}

export interface PlatformSubscriptionsSummary {
  active: number;
  trialing: number;
  expiringSoon: number;
  expired: number;
  cancelled: number;
  inactive: number;
  noPlan: number;
  /** On an active plan that costs money. */
  paying: number;
  free: number;
  mrr: number;
}

export interface PlatformSubscriptionsPage {
  summary: PlatformSubscriptionsSummary;
  subscriptions: PlatformSubscriptionRow[];
  total: number;
  page: number;
  pageSize: number;
}

export type PlatformSubscriptionFilters = { search?: string; status?: string; expiringSoon?: boolean; planId?: string; page?: number; limit?: number };

function subscriptionsQuery(filters: PlatformSubscriptionFilters) {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.status) params.set("status", filters.status);
  if (filters.expiringSoon) params.set("expiringSoon", "true");
  if (filters.planId) params.set("planId", filters.planId);
  params.set("page", String(filters.page ?? 1));
  params.set("limit", String(filters.limit ?? 25));
  return params.toString();
}

export function usePlatformSubscriptions(filters: PlatformSubscriptionFilters = {}) {
  const qs = subscriptionsQuery(filters);
  return useQuery({
    queryKey: ["platform-subscriptions", filters],
    queryFn: () => api.get<PlatformSubscriptionsPage>(`/api/platform/subscriptions?${qs}`),
    placeholderData: keepPreviousData,
  });
}

/** Every row the filters match, not just the page on screen — for the CSV export. */
export async function fetchAllPlatformSubscriptions(filters: Omit<PlatformSubscriptionFilters, "page" | "limit">) {
  const { items } = await fetchAllPages<PlatformSubscriptionRow>(async (page) => {
    const result = await api.get<PlatformSubscriptionsPage>(`/api/platform/subscriptions?${subscriptionsQuery({ ...filters, page, limit: 100 })}`);
    return { items: result.subscriptions, total: result.total };
  });
  return items;
}

// -------- Support tickets --------

export type SupportTicketKind = "support" | "demo_request" | "event_report" | "expo_claim";

export type SupportTicketStatus = "open" | "in_progress" | "waiting_customer" | "resolved" | "closed";
export type SupportTicketPriority = "low" | "medium" | "high" | "urgent";
export type SupportTicketCategory = "account" | "exhibition" | "exhibitor" | "visitor" | "payment" | "subscription" | "technical" | "other";

interface SupportUserRef {
  id: string;
  email: string;
  fullName: string | null;
}

export interface SupportTicketListItem {
  id: string;
  kind: SupportTicketKind;
  subject: string;
  category: SupportTicketCategory;
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  requesterName: string | null;
  requesterEmail: string | null;
  companyName: string | null;
  organizer: { id: string; name: string } | null;
  assignedToUser: SupportUserRef | null;
  createdAt: string;
  lastActivityAt: string;
  messageCount: number;
}

export interface SupportTicketMessage {
  id: string;
  ticketId: string;
  authorUserId: string | null;
  authorUser: SupportUserRef | null;
  body: string;
  isInternalNote: boolean;
  createdAt: string;
}

export interface SupportTicketDetail {
  id: string;
  kind: SupportTicketKind;
  subject: string;
  category: SupportTicketCategory;
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  requesterName: string | null;
  requesterEmail: string | null;
  companyName: string | null;
  requesterUserId: string | null;
  requesterUser: SupportUserRef | null;
  organizerId: string | null;
  organizer: { id: string; name: string } | null;
  eventType: string | null;
  expectedEventsPerYear: string | null;
  source: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  assignedToUserId: string | null;
  assignedToUser: SupportUserRef | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  messages: SupportTicketMessage[];
}

export interface SupportTicketPage {
  tickets: SupportTicketListItem[];
  pageInfo: { page: number; limit: number; total: number; totalPages: number };
  summary: {
    open: number;
    inProgress: number;
    waiting: number;
    resolved: number;
    unassigned: number;
    highPriority: number;
    demoRequests: number;
    total: number;
  };
}

export function useSupportTickets(
  filters: { search?: string; status?: string; priority?: string; category?: string; kind?: SupportTicketKind; assignedToUserId?: string; unassigned?: boolean; page?: number; limit?: number } = {}
) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== "") params.set(k, String(v));
  });
  const qs = params.toString();
  return useQuery({
    queryKey: ["support-tickets", filters],
    queryFn: () => api.get<SupportTicketPage>(`/api/platform/support${qs ? `?${qs}` : ""}`),
  });
}

export function useSupportTicket(id: string | undefined) {
  return useQuery({
    queryKey: ["support-ticket", id],
    queryFn: () => api.get<{ ticket: SupportTicketDetail }>(`/api/platform/support/${id}`).then((r) => r.ticket),
    enabled: !!id,
  });
}

export function useCreateSupportTicket() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      subject: string;
      description: string;
      category: SupportTicketCategory;
      priority: SupportTicketPriority;
      requesterName?: string;
      requesterEmail?: string;
      organizerId?: string;
    }) => api.post<{ ticket: SupportTicketDetail }>("/api/platform/support", data).then((r) => r.ticket),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["support-tickets"] });
    },
  });
}

export function useUpdateSupportTicket() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      status?: SupportTicketStatus;
      priority?: SupportTicketPriority;
      assignedToUserId?: string | null;
    }) => api.patch<{ ticket: SupportTicketDetail }>(`/api/platform/support/${id}`, data).then((r) => r.ticket),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["support-tickets"] });
      queryClient.invalidateQueries({ queryKey: ["support-ticket", variables.id] });
    },
  });
}

export function useAddSupportMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ticketId, body, isInternalNote }: { ticketId: string; body: string; isInternalNote: boolean }) =>
      api.post<{ message: SupportTicketMessage }>(`/api/platform/support/${ticketId}/messages`, { body, isInternalNote }).then((r) => r.message),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["support-ticket", variables.ticketId] });
      queryClient.invalidateQueries({ queryKey: ["support-tickets"] });
    },
  });
}

// -------- Platform settings --------

export interface PlatformSettingsData {
  id: string;
  platformName: string;
  supportEmail: string | null;
  /** Public support phone. Null = not published (nothing is shown to visitors). */
  supportPhone: string | null;
  /** Free-text support hours, e.g. "Mon–Sat, 9 AM–7 PM IST". Null = not published. */
  supportHours: string | null;
  /** Office address shown on Contact, Privacy and Terms pages. Null = not published. */
  supportAddress: string | null;
  /** Grievance Officer shown on the Privacy Policy. Null = not published. */
  grievanceOfficerName: string | null;
  grievanceOfficerEmail: string | null;
  allowOrganizerRegistration: boolean;
  allowExhibitionCreation: boolean;
  /** A new organizer's first event needs a super admin's approval before it can go live. */
  requireEventReview: boolean;
  /** What AI help may cost in a month, in rupees. Null or 0 = AI help is off. */
  aiMonthlyLimitInr: number | null;
  /** Organizers may let exhibitors pay for a stall in parts. */
  stallPaymentPlansEnabled: boolean;
  expoPassEnabled: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string | null;
  updatedAt: string;
  updatedByUserId: string | null;
}

export function usePlatformSettings() {
  return useQuery({
    queryKey: ["platform-settings"],
    queryFn: () => api.get<{ settings: PlatformSettingsData }>("/api/platform/settings").then((r) => r.settings),
  });
}

/** Whether AI help can work on this server, and what it has cost since the first of the month. */
export function useAiSpending() {
  return useQuery({
    queryKey: ["platform-settings", "ai"],
    queryFn: () => api.get<{ ai: { keyReady: boolean; spentThisMonthInr: number } }>("/api/platform/settings").then((r) => r.ai),
  });
}

export function useUpdatePlatformSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<Omit<PlatformSettingsData, "id" | "updatedAt" | "updatedByUserId">>) =>
      api.patch<{ settings: PlatformSettingsData }>("/api/platform/settings", data).then((r) => r.settings),
    onSuccess: (settings) => {
      queryClient.setQueryData(["platform-settings"], settings);
      // Public pages (footer, contact, help) read these details via useSiteContact.
      queryClient.invalidateQueries({ queryKey: ["site-contact"] });
    },
  });
}


// -------- Event categories --------
export interface PlatformEventCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  /** Set on a sub-category (a genre): its parent category. */
  parent?: { id: string; name: string } | null;
  parentCategoryId: string | null;
  active: boolean;
  sortOrder: number;
}

export interface PlatformEventCategoryList {
  categories: PlatformEventCategory[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PlatformEventCategoryFilters {
  search?: string;
  active?: "true" | "false" | "all";
  sort?: "order" | "name" | "newest" | "oldest";
  page?: number;
  limit?: number;
}

export function usePlatformEventCategories(filters: PlatformEventCategoryFilters = {}) {
  const params = new URLSearchParams();
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  params.set("active", filters.active ?? "true");
  params.set("sort", filters.sort ?? "order");
  params.set("page", String(filters.page ?? 1));
  params.set("limit", String(filters.limit ?? 25));

  return useQuery({
    queryKey: ["platform-event-categories", filters],
    queryFn: () => api.get<PlatformEventCategoryList>(`/api/platform/event-categories?${params.toString()}`),
  });
}

export function usePlatformEventCategoryOptions(search = "") {
  const params = new URLSearchParams({
    active: "true",
    sort: "order",
    page: "1",
    limit: "25",
  });
  if (search.trim()) params.set("search", search.trim());

  return useQuery({
    queryKey: ["platform-event-category-options", search],
    queryFn: () => api.get<PlatformEventCategoryList>(`/api/platform/event-categories?${params.toString()}`),
  });
}

export function usePlatformEventCategory(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-event-category", id],
    queryFn: () => api.get<{ category: PlatformEventCategory }>(`/api/platform/event-categories/${id}`).then((r) => r.category),
    enabled: !!id,
  });
}

export function useCreateEventCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; slug?: string; description?: string; parentCategoryId?: string | null; active?: boolean; sortOrder?: number }) =>
      api.post<{ category: PlatformEventCategory }>("/api/platform/event-categories", data).then((r) => r.category),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-event-categories"] });
      queryClient.invalidateQueries({ queryKey: ["platform-event-category-options"] });
    },
  });
}

export function useUpdateEventCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; name?: string; slug?: string; description?: string | null; parentCategoryId?: string | null; active?: boolean; sortOrder?: number }) =>
      api.patch<{ category: PlatformEventCategory }>(`/api/platform/event-categories/${id}`, data).then((r) => r.category),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-event-categories"] });
      queryClient.invalidateQueries({ queryKey: ["platform-event-category-options"] });
    },
  });
}

export function useArchiveEventCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/platform/event-categories/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-event-categories"] });
      queryClient.invalidateQueries({ queryKey: ["platform-event-category-options"] });
    },
  });
}

export interface OrganizerEventCategoryList {
  categories: PlatformEventCategory[];
  total: number;
  page: number;
  pageSize: number;
}

export function useOrganizerEventCategories(search = "", page = 1, limit = 25) {
  const params = new URLSearchParams({
    active: "true",
    page: String(page),
    limit: String(limit),
  });
  if (search.trim()) params.set("search", search.trim());

  return useQuery({
    queryKey: ["event-categories", { search, page, limit }],
    queryFn: () => api.get<OrganizerEventCategoryList>(`/api/event-categories?${params.toString()}`),
  });
}

/** The active genres (sub-categories) of one category, for the event form's Genre field. */
export function useOrganizerEventGenres(categoryId: string | undefined) {
  return useQuery({
    queryKey: ["event-categories", "genres", categoryId],
    queryFn: () => api.get<OrganizerEventCategoryList>(`/api/event-categories?${new URLSearchParams({ active: "true", limit: "100", parentId: categoryId! }).toString()}`),
    enabled: Boolean(categoryId),
    staleTime: 5 * 60 * 1000,
  });
}

export function useOrganizerEventCategory(id: string | undefined) {
  return useQuery({
    queryKey: ["event-category", id],
    queryFn: () => api.get<{ category: PlatformEventCategory }>(`/api/event-categories/${id}`).then((r) => r.category),
    enabled: !!id,
  });
}

export interface PlatformPersonalizationAnalytics {
  from: string;
  to: string;
  interactions: Record<string, number>;
  recommendation: { impressions: number; clicks: number; ctr: number };
  uniqueVisitors: number;
}

export function usePlatformPersonalizationAnalytics(filters: { from: string; to: string }) {
  const params = new URLSearchParams({ from: filters.from, to: filters.to });
  return useQuery({
    queryKey: ["platform-personalization-analytics", filters],
    queryFn: () => api.get<PlatformPersonalizationAnalytics>(`/api/personalization/analytics?${params.toString()}`),
  });
}

// -------- Plan purchases (organizers buying ExhibitTix plans) --------

export interface PlatformPlanPurchaseRefund {
  id: string;
  amount: number;
  status: "REQUESTED" | "PROCESSING" | "SUCCEEDED" | "FAILED";
  reason: string;
  reasonNote: string | null;
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface PlatformPlanPurchase {
  id: string;
  organizer: { id: string; name: string };
  planCode: string;
  planName: string;
  status: "pending" | "paid" | "failed" | "cancelled" | "refunded";
  listPrice: number;
  discountAmount: number;
  referralCreditAmount: number;
  amount: number;
  currency: string;
  offerCode: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string | null;
  refundedAt: string | null;
  createdAt: string;
  payment: { id: string; status: string; provider: string | null; amount: number; refundedAmount: number } | null;
  refunds: PlatformPlanPurchaseRefund[];
  refundInProgress: boolean;
  canRefund: boolean;
  /** True for an add-on pack (extra attendees, stalls, seat or Annual event), not a plan. */
  isAddOn?: boolean;
}

export function usePlatformPlanPurchases(organizerId: string | undefined) {
  return useQuery({
    queryKey: ["platform-plan-purchases", organizerId],
    queryFn: () =>
      api.get<{ purchases: PlatformPlanPurchase[]; total: number }>(`/api/platform/plan-purchases?organizerId=${organizerId}&pageSize=50`),
    enabled: !!organizerId,
  });
}

/** Every organizer's plan and add-on purchases, newest first, for the platform-wide Purchases page. */
export function useAllPlanPurchases(filter: { status?: string; kind?: "plan" | "add_on"; page: number }) {
  const params = new URLSearchParams({ page: String(filter.page), pageSize: "25" });
  if (filter.status) params.set("status", filter.status);
  if (filter.kind) params.set("kind", filter.kind);
  return useQuery({
    queryKey: ["platform-plan-purchases-all", filter],
    queryFn: () => api.get<{ purchases: PlatformPlanPurchase[]; total: number; page: number; pageSize: number; received: number; refunded: number }>(`/api/platform/plan-purchases?${params}`),
    placeholderData: (previous) => previous,
  });
}

function invalidatePlanPurchase(queryClient: ReturnType<typeof useQueryClient>, organizerId: string) {
  queryClient.invalidateQueries({ queryKey: ["platform-plan-purchases-all"] });
  queryClient.invalidateQueries({ queryKey: ["platform-plan-purchases", organizerId] });
  queryClient.invalidateQueries({ queryKey: ["platform-organizer-subscription", organizerId] });
}

export function useRefundPlanPurchase(organizerId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ purchaseId, ...body }: { purchaseId: string; reason: string; reasonNote: string; idempotencyKey: string }) =>
      api.post<{ refund: PlatformPlanPurchaseRefund; purchase: PlatformPlanPurchase }>(`/api/platform/plan-purchases/${purchaseId}/refund`, body),
    onSuccess: () => invalidatePlanPurchase(queryClient, organizerId),
  });
}

export function useMockCompletePlanRefund(organizerId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ purchaseId, refundId, outcome }: { purchaseId: string; refundId: string; outcome: "success" | "failure" }) =>
      api.post<{ purchase: PlatformPlanPurchase }>(`/api/platform/plan-purchases/${purchaseId}/refunds/${refundId}/mock-complete`, { outcome }),
    onSuccess: () => invalidatePlanPurchase(queryClient, organizerId),
  });
}

export interface EventLanguage {
  id: string;
  name: string;
  slug: string;
}

export interface PlatformEventLanguage extends EventLanguage {
  active: boolean;
  sortOrder: number;
  /** How many events are held in this language. */
  eventCount: number;
}

export function usePlatformEventLanguages(filters: { search?: string; active?: "true" | "all" } = {}) {
  const params = new URLSearchParams({ active: filters.active ?? "true", limit: "100" });
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  return useQuery({
    queryKey: ["platform-event-languages", filters],
    queryFn: () => api.get<{ languages: PlatformEventLanguage[]; total: number }>(`/api/platform/event-languages?${params.toString()}`),
  });
}

function useInvalidateEventLanguages() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["platform-event-languages"] });
    queryClient.invalidateQueries({ queryKey: ["event-languages"] });
    queryClient.invalidateQueries({ queryKey: ["public-event-languages"] });
  };
}

export function useCreateEventLanguage() {
  const invalidate = useInvalidateEventLanguages();
  return useMutation({
    mutationFn: (data: { name: string; slug?: string; active?: boolean; sortOrder?: number }) =>
      api.post<{ language: PlatformEventLanguage }>("/api/platform/event-languages", data).then((r) => r.language),
    onSuccess: invalidate,
  });
}

export function useUpdateEventLanguage() {
  const invalidate = useInvalidateEventLanguages();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; name?: string; slug?: string; active?: boolean; sortOrder?: number }) =>
      api.patch<{ language: PlatformEventLanguage }>(`/api/platform/event-languages/${id}`, data).then((r) => r.language),
    onSuccess: invalidate,
  });
}

export function useArchiveEventLanguage() {
  const invalidate = useInvalidateEventLanguages();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/platform/event-languages/${id}`),
    onSuccess: invalidate,
  });
}

/** The active languages an organizer can mark an event with. */
export function useOrganizerEventLanguages() {
  return useQuery({
    queryKey: ["event-languages"],
    queryFn: () => api.get<{ languages: EventLanguage[] }>("/api/event-languages").then((r) => r.languages),
    staleTime: 5 * 60 * 1000,
  });
}

export interface EventFormat {
  id: string;
  name: string;
  slug: string;
}

export interface PlatformEventFormat extends EventFormat {
  active: boolean;
  sortOrder: number;
  /** How many events have this format. */
  eventCount: number;
}

export function usePlatformEventFormats(filters: { search?: string; active?: "true" | "all" } = {}) {
  const params = new URLSearchParams({ active: filters.active ?? "true", limit: "100" });
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  return useQuery({
    queryKey: ["platform-event-formats", filters],
    queryFn: () => api.get<{ formats: PlatformEventFormat[]; total: number }>(`/api/platform/event-formats?${params.toString()}`),
  });
}

function useInvalidateEventFormats() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["platform-event-formats"] });
    queryClient.invalidateQueries({ queryKey: ["event-formats"] });
    queryClient.invalidateQueries({ queryKey: ["public-event-formats"] });
  };
}

export function useCreateEventFormat() {
  const invalidate = useInvalidateEventFormats();
  return useMutation({
    mutationFn: (data: { name: string; slug?: string; active?: boolean; sortOrder?: number }) =>
      api.post<{ format: PlatformEventFormat }>("/api/platform/event-formats", data).then((r) => r.format),
    onSuccess: invalidate,
  });
}

export function useUpdateEventFormat() {
  const invalidate = useInvalidateEventFormats();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; name?: string; slug?: string; active?: boolean; sortOrder?: number }) =>
      api.patch<{ format: PlatformEventFormat }>(`/api/platform/event-formats/${id}`, data).then((r) => r.format),
    onSuccess: invalidate,
  });
}

export function useArchiveEventFormat() {
  const invalidate = useInvalidateEventFormats();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/platform/event-formats/${id}`),
    onSuccess: invalidate,
  });
}

/** The active formats an organizer can give an event. */
export function useOrganizerEventFormats() {
  return useQuery({
    queryKey: ["event-formats"],
    queryFn: () => api.get<{ formats: EventFormat[] }>("/api/event-formats").then((r) => r.formats),
    staleTime: 5 * 60 * 1000,
  });
}

// -------- Fees & pricing --------

export interface PricingVersionData {
  id: string;
  code: string;
  description: string | null;
  platformFeeType: "none" | "fixed" | "percentage" | "percentage_plus_fixed";
  platformFeePercent: number | null;
  platformFeeFixedAmount: number | null;
  feePaidBy: "organizer" | "attendee";
  taxMode: "none" | "configured";
  taxPercent: number | null;
  taxBasis: "base_amount" | "base_plus_fee" | null;
  processingFeePercent: number | null;
  currency: string;
  effectiveFrom: string;
  active: boolean;
  paymentCount: number;
}

export type PricingVersionInput = Pick<
  PricingVersionData,
  "platformFeeType" | "feePaidBy" | "taxMode"
> & {
  description?: string;
  platformFeePercent?: number;
  platformFeeFixedAmount?: number;
  processingFeePercent?: number;
  taxPercent?: number;
  taxBasis?: "base_amount" | "base_plus_fee";
  /** Required by the API when this starts charging a platform fee. */
  acknowledgedPublicTerms?: boolean;
};

export function usePricingVersions() {
  return useQuery({
    queryKey: ["platform-pricing-versions"],
    queryFn: () => api.get<{ currentId: string | null; versions: PricingVersionData[] }>("/api/platform/pricing-versions"),
  });
}

export function usePublishPricingVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PricingVersionInput) => api.post("/api/platform/pricing-versions", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["platform-pricing-versions"] }),
  });
}

// -------- Plan catalogue (prices and limits) --------

export interface CataloguePlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  billingInterval: "monthly" | "yearly" | "one_time" | "custom";
  price: number;
  currency: string;
  active: boolean;
  eventLimit: number | null;
  visitorLimit: number | null;
  exhibitorLimit: number | null;
  stallLimit: number | null;
  teamMemberLimit: number | null;
  attendeePerEventLimit: number | null;
  subscriberCount: number;
  /** New organizers start on it, so it can't be switched off. */
  alwaysOn: boolean;
  /** Includes floor plans, stalls and exhibitors. */
  exhibitions: boolean;
  websiteTagline: string | null;
  websitePoints: string[];
  websiteSupport: string | null;
  recommended: boolean;
  /** AI help each month: brochure fills and questions. Null: no monthly count. */
  aiHelp: { expo_draft: number; ask_event: number } | null;
}

export type CataloguePlanPatch = Partial<
  Pick<CataloguePlan, "name" | "description" | "price" | "active" | "eventLimit" | "visitorLimit" | "exhibitorLimit" | "stallLimit" | "teamMemberLimit" | "attendeePerEventLimit" | "websiteTagline" | "websitePoints" | "websiteSupport" | "recommended">
>;

export function usePlanCatalogue() {
  return useQuery({
    queryKey: ["platform-plan-catalogue"],
    queryFn: () => api.get<{ plans: CataloguePlan[] }>("/api/platform/plan-catalogue").then((r) => r.plans),
  });
}

export function useUpdateCataloguePlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: CataloguePlanPatch & { id: string }) => api.patch(`/api/platform/plan-catalogue/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-plan-catalogue"] });
      queryClient.invalidateQueries({ queryKey: ["platform-plans"] });
      queryClient.invalidateQueries({ queryKey: ["public-plans"] });
    },
  });
}

export interface AddOnRateData {
  id: string;
  planCode: string;
  kind: "ATTENDEES" | "STALLS" | "SEAT" | "ANNUAL_EVENT";
  packSize: number;
  price: number;
  maxTotal: number | null;
  maxPacks: number | null;
}

export function useAddOnRates() {
  return useQuery({
    queryKey: ["platform-add-on-rates"],
    queryFn: () => api.get<{ rates: AddOnRateData[] }>("/api/platform/plan-catalogue/add-on-rates").then((r) => r.rates),
  });
}

export function useUpdateAddOnRate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: Partial<Pick<AddOnRateData, "packSize" | "price" | "maxTotal" | "maxPacks">> & { id: string }) =>
      api.patch(`/api/platform/plan-catalogue/add-on-rates/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-add-on-rates"] });
      queryClient.invalidateQueries({ queryKey: ["public-plans"] });
    },
  });
}

// -------- Launch offers --------

export interface LaunchOffersData {
  foundingEnabled: boolean;
  foundingSlotLimit: number;
  foundingDiscountPercent: number;
  foundingDiscountMonths: number;
  firstGrowthFree: boolean;
  /** Growth Annual's launch price. Null: no launch price. */
  annualLaunchPrice: number | null;
  /** ISO time of the last moment the launch price can be bought. */
  annualLaunchDeadline: string;
  /** Founding organizers so far. */
  foundingClaimed: number;
}

export function useLaunchOffers() {
  return useQuery({
    queryKey: ["platform-launch-offers"],
    queryFn: () => api.get<{ offers: LaunchOffersData }>("/api/platform/plan-catalogue/launch-offers").then((r) => r.offers),
  });
}

export function useUpdateLaunchOffers() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<Omit<LaunchOffersData, "foundingClaimed">>) => api.patch("/api/platform/plan-catalogue/launch-offers", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-launch-offers"] });
      queryClient.invalidateQueries({ queryKey: ["public-plans"] });
    },
  });
}


// -------- Pre-live event review --------

export interface PendingEventReview {
  id: string;
  title: string;
  eventType: string;
  city: string | null;
  venue: string | null;
  startDate: string | null;
  endDate: string | null;
  status: string;
  reviewRequestedAt: string;
  organizer: { id: string; name: string; kycStatus: string };
}

export function usePlatformEventReviews() {
  return useQuery({
    queryKey: ["platform-event-reviews"],
    queryFn: () => api.get<{ events: PendingEventReview[] }>("/api/platform/event-reviews").then((r) => r.events),
  });
}

export function useDecideEventReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { eventId: string; decision: "approve" | "reject"; reason?: string }) =>
      api.post(`/api/platform/event-reviews/${input.eventId}/${input.decision}`, input.decision === "reject" ? { reason: input.reason } : {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-event-reviews"] });
      queryClient.invalidateQueries({ queryKey: ["platform-dashboard"] });
    },
  });
}

/** A comment shown on an event page that visitors reported, with the reports still waiting. */
export interface ReportedComment {
  id: string;
  rating: number;
  comment: string | null;
  reply: string | null;
  /** Still on the event page (the organizer can take it off themselves). */
  shown: boolean;
  author: string | null;
  event: { id: string; title: string };
  organizer: { id: string; name: string };
  firstReportedAt: string | null;
  reports: Array<{ id: string; reason: string; reasonLabel: string; details: string | null; createdAt: string }>;
}

export function usePlatformCommentReports() {
  return useQuery({
    queryKey: ["platform-comment-reports"],
    queryFn: () => api.get<{ comments: ReportedComment[] }>("/api/platform/comment-reports").then((r) => r.comments),
  });
}

export function useDecideCommentReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { feedbackId: string; decision: "keep" | "remove" }) => api.post(`/api/platform/comment-reports/${input.feedbackId}/${input.decision}`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["platform-comment-reports"] }),
  });
}
