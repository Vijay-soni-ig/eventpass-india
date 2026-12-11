import type { NotificationAudience, NotificationCatalogItem } from "@/hooks/useNotifications";

const GROUP_TITLE: Record<NotificationAudience, string> = {
  organizer: "Your organizer team",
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
    .filter((group) => group.items.length > 0);
}
