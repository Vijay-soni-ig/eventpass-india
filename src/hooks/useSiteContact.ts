import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

// Used only until the Super Admin has set a support email. Never invent a phone
// number: a phone (or hours) is shown only when it has been configured.
export const DEFAULT_SUPPORT_EMAIL = "support@exhibittix.com";

export interface SiteContact {
  supportEmail: string;
  supportPhone: string | null;
  supportHours: string | null;
  /** Registered/office address — shown only when the Super Admin has set it. */
  supportAddress: string | null;
  /** Grievance Officer (IT Rules / DPDP) — shown only when the Super Admin has set it. */
  grievanceOfficerName: string | null;
  grievanceOfficerEmail: string | null;
}

interface SiteContactResponse {
  contact: {
    supportEmail: string | null;
    supportPhone: string | null;
    supportHours: string | null;
    supportAddress?: string | null;
    grievanceOfficerName?: string | null;
    grievanceOfficerEmail?: string | null;
  };
}

/** `tel:` href for a human-entered phone number ("+91 22 5555 0100" -> "tel:+912255550100"). */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/**
 * Public contact details managed in Super Admin > Settings. Always returns a
 * usable value (never throws, never blocks rendering): while loading or if the
 * request fails, it falls back to the default support email and no phone.
 */
export function useSiteContact(): SiteContact {
  const { data } = useQuery({
    queryKey: ["site-contact"],
    queryFn: () => api.get<SiteContactResponse>("/api/public/site-contact"),
    staleTime: 10 * 60 * 1000,
    retry: 1,
  });
  return {
    supportEmail: data?.contact.supportEmail || DEFAULT_SUPPORT_EMAIL,
    supportPhone: data?.contact.supportPhone || null,
    supportHours: data?.contact.supportHours || null,
    supportAddress: data?.contact.supportAddress || null,
    grievanceOfficerName: data?.contact.grievanceOfficerName || null,
    grievanceOfficerEmail: data?.contact.grievanceOfficerEmail || null,
  };
}
