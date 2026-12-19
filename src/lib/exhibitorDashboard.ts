import type { Participation } from "@/hooks/exhibitor/useParticipations";

const DASHBOARD_CONFIRMED_LIMIT = 5;

/**
 * Confirmed exhibitions for the dashboard: upcoming and running ones first (soonest start at the top), then ones
 * that have ended (most recent first), at most five.
 */
export function dashboardConfirmed(participations: Participation[], now = Date.now()) {
  const endOf = (p: Participation) => {
    const value = p.exhibition?.endDate ?? p.exhibition?.startDate;
    return value ? new Date(value).getTime() : Number.POSITIVE_INFINITY;
  };
  const startOf = (p: Participation) => (p.exhibition?.startDate ? new Date(p.exhibition.startDate).getTime() : Number.POSITIVE_INFINITY);
  const confirmed = participations.filter((p) => p.status === "confirmed");
  const upcoming = confirmed.filter((p) => endOf(p) >= now).sort((a, b) => startOf(a) - startOf(b));
  const ended = confirmed.filter((p) => endOf(p) < now).sort((a, b) => endOf(b) - endOf(a));
  return [
    ...upcoming.map((participation) => ({ participation, ended: false })),
    ...ended.map((participation) => ({ participation, ended: true })),
  ].slice(0, DASHBOARD_CONFIRMED_LIMIT);
}

const NEW_ACCOUNT_MS = 24 * 60 * 60 * 1000;

/**
 * The dashboard greeting. Someone with no applications yet whose business is still unnamed, or whose account is less
 * than a day old, is new here: they get a plain welcome and the next step. Everyone else is welcomed back.
 */
export function exhibitorGreeting(input: {
  businessName: string | null | undefined;
  /** Applications/bookings this business has, or null while unknown (loading or failed). */
  participationCount: number | null;
  accountCreatedAt: string | null | undefined;
  now?: number;
}) {
  const hasName = !!input.businessName?.trim();
  const createdAt = input.accountCreatedAt ? Date.parse(input.accountCreatedAt) : Number.NaN;
  const recentAccount = Number.isFinite(createdAt) && (input.now ?? Date.now()) - createdAt < NEW_ACCOUNT_MS;
  // Unknown counts as "has some": never call a returning user new.
  const isNew = input.participationCount === 0 && (!hasName || recentAccount);
  if (!isNew) return { isNew: false as const, title: "Welcome back," };
  return hasName
    ? { isNew: true as const, title: "Welcome,", nextStep: { text: "Next, find an exhibition and apply to exhibit.", label: "Find exhibitions", to: "/exhibitor-dashboard/discover" } }
    : { isNew: true as const, title: "Welcome,", nextStep: { text: "Start by adding your business name. Organizers see it when you apply.", label: "Set up your business", to: "/exhibitor-dashboard/business/profile" } };
}

/**
 * What the "Net stall spend" card shows. A business with nothing booked shows ₹0; the plain "Owners and admins only"
 * appears only when the person's role in this business really cannot see payments.
 */
export function netStallSpendDisplay(input: {
  selectionRequired: boolean;
  /** Their role in this business is known (the sign-in roles list it). */
  roleKnown: boolean;
  canViewFinancials: boolean;
  paymentsError: boolean;
  netSpend: number | null | undefined;
  /** Bookings this business has, or null when not known. */
  participationCount: number | null;
  format: (value: number) => string;
}): string {
  if (input.selectionRequired) return "Select business";
  if (input.canViewFinancials) return input.paymentsError ? "Unavailable" : input.format(input.netSpend ?? 0);
  if (input.roleKnown) return "Owners and admins only";
  // No role yet: a brand-new account (no business, or one made a moment ago). Nothing booked means nothing spent.
  return input.participationCount === 0 || input.participationCount === null ? input.format(0) : "—";
}
