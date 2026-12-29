import type { NotificationAudience, NotificationCatalogItem } from "@/hooks/useNotifications";

const GROUP_TITLE: Record<NotificationAudience, string> = {
  organizer: "Your events",
  exhibitor: "Your exhibitor business",
  attendee: "Events, tickets and support",
  support: "Platform support",
};

const DEFAULT_ORDER: NotificationAudience[] = ["organizer", "exhibitor", "attendee", "support"];

/** The catalogue split into titled groups, the page's own group first, empty groups left out. */
export function channelPreferenceGroups(catalog: NotificationCatalogItem[], first?: NotificationAudience) {
  const order = first ? [first, ...DEFAULT_ORDER.filter((audience) => audience !== first)] : DEFAULT_ORDER;
  return order
    .map((audience) => ({ audience, title: GROUP_TITLE[audience], items: catalog.filter((item) => item.audience === audience) }))
    .filter((group) => group.items.length > 0)
    // The few most people want first; the rest fold away. A group with no such few shows everything.
    .map((group) => {
      const main = group.items.filter((item) => item.main);
      return main.length > 0 ? { ...group, items: main, more: group.items.filter((item) => !item.main) } : { ...group, more: [] };
    });
}

/** "98765 43210", "+91 98765-43210" or "098765 43210" as an international number; null when it is not one. */
export function whatsAppNumber(input: string): string | null {
  const text = input.replace(/[\s().-]/g, "");
  const digits = text.replace(/^\+|^00/, "");
  if (!/^\d+$/.test(digits)) return null;
  if (/^(\+|00)/.test(text)) return digits.length >= 8 && digits.length <= 15 && digits[0] !== "0" ? `+${digits}` : null;
  const indian = digits.replace(/^0/, "").replace(/^91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(indian) ? `+91${indian}` : null;
}
