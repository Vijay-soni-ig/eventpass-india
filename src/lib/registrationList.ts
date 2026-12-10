export type RegistrationStatus = "PENDING" | "CONFIRMED" | "CANCELLED" | "WAITLISTED";
export type RegistrationView = "ALL" | RegistrationStatus;

export type RegistrationTotals = { total: number; pending: number; confirmed: number; cancelled: number; waitlisted?: number };

/** The badge colour key and the words shown for each registration status. */
export const REGISTRATION_STATUS: Record<RegistrationStatus, { badge: string; label: string }> = {
  PENDING: { badge: "pending", label: "Needs approval" },
  CONFIRMED: { badge: "confirmed", label: "Confirmed" },
  WAITLISTED: { badge: "reserved", label: "Waitlisted" },
  CANCELLED: { badge: "cancelled", label: "Cancelled" },
};

export const REGISTRATION_VIEWS: { value: RegistrationView; label: string; tone: string }[] = [
  { value: "ALL", label: "All registrations", tone: "text-foreground" },
  { value: "PENDING", label: "Needs approval", tone: "text-warning-ink" },
  { value: "CONFIRMED", label: "Confirmed", tone: "text-success-ink" },
  { value: "WAITLISTED", label: "Waitlisted", tone: "text-primary" },
  { value: "CANCELLED", label: "Cancelled", tone: "text-muted-foreground" },
];

export function registrationViewCounts(totals: RegistrationTotals | null | undefined): Record<RegistrationView, number> | null {
  if (!totals) return null;
  return {
    ALL: totals.total,
    PENDING: totals.pending,
    CONFIRMED: totals.confirmed,
    WAITLISTED: totals.waitlisted ?? 0,
    CANCELLED: totals.cancelled,
  };
}

/** One line that says how full the event is and how registration behaves. */
export function registrationSummary(
  settings: { enabled: boolean; capacity: number | null; requiresApproval: boolean; waitlistEnabled?: boolean } | null,
  totals: RegistrationTotals | null | undefined,
): string | null {
  if (!settings) return null;
  const parts: string[] = [settings.enabled ? "Registration open" : "Registration closed"];
  if (settings.capacity !== null) {
    // Pending registrations hold a spot until they are approved or cancelled.
    const taken = totals ? totals.pending + totals.confirmed : null;
    parts.push(taken === null ? `${settings.capacity} spots` : `${taken} of ${settings.capacity} spots taken`);
  } else {
    parts.push("No capacity limit");
  }
  parts.push(settings.requiresApproval ? "You approve each registration" : "Approved automatically");
  if (settings.waitlistEnabled) parts.push("Waitlist on");
  return parts.join(" · ");
}

export const REGISTRATION_TABS = ["list", "analytics", "settings"] as const;
export type RegistrationTab = (typeof REGISTRATION_TABS)[number];

export const registrationTabFromParam = (value: string | null): RegistrationTab =>
  (REGISTRATION_TABS as readonly string[]).includes(value ?? "") ? (value as RegistrationTab) : "list";
