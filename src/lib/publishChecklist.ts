import type { EventRecord } from "@/hooks/useEvents";
import type { Exhibition } from "@/types/exhibitor";

/**
 * One line of the "before you publish" checklist an organizer sees on an event or
 * exhibition overview. `required` items mirror the server's publish gate
 * (assertEventPublishReady / assertPublishReady): the server stays the authority.
 * Recommended items are not enforced; they are what makes a public page convincing.
 * `to` opens the screen that holds the field; its hash names the field wrapper
 * (`field-<key>`) that useFieldFromHash scrolls to and focuses.
 */
export interface ChecklistItem {
  key: string;
  label: string;
  done: boolean;
  required: boolean;
  /** What to do, shown while the item is missing. */
  hint: string;
  to: string;
}

export interface ChecklistSummary {
  items: ChecklistItem[];
  done: number;
  total: number;
  missingRequired: ChecklistItem[];
  missingRecommended: ChecklistItem[];
}

export function summarizeChecklist(items: ChecklistItem[]): ChecklistSummary {
  return {
    items,
    done: items.filter((item) => item.done).length,
    total: items.length,
    missingRequired: items.filter((item) => item.required && !item.done),
    missingRecommended: items.filter((item) => !item.required && !item.done),
  };
}

const filled = (value: string | null | undefined) => Boolean(value?.trim());

type EventChecklistFields = Pick<EventRecord, "id" | "title" | "description" | "startDate" | "endDate" | "venue" | "city" | "coverImageUrl" | "refundPolicy"> & {
  categoryId?: string | null;
  category?: { id: string } | null;
};

/** Where an organizer connects their payment account (the Payments card in Settings). */
export const PAYMENT_ACCOUNT_PATH = "/organizer/settings#field-payment-account";

/**
 * Whether paid tickets can actually be bought. `canTakePaidOrders` comes from the organizer's payment
 * settings (GET /api/organizer/payment-account), computed by the same rule checkout uses; undefined while
 * unknown (loading, or no permission to see payments), when the item is left out.
 */
export interface PaymentReadiness {
  hasPaidTickets: boolean;
  canTakePaidOrders: boolean | undefined;
}

/**
 * "Payment account connected": recommended, not required, and only for something selling paid tickets.
 * Publishing still works without it, but buyers can't pay for paid tickets until it is done.
 */
export function paymentAccountItems(payments: PaymentReadiness | undefined): ChecklistItem[] {
  if (!payments?.hasPaidTickets || payments.canTakePaidOrders === undefined) return [];
  return [{
    key: "payment-account",
    label: "Payment account connected",
    done: payments.canTakePaidOrders,
    required: false,
    hint: "Paid tickets can't be bought until you connect your payment account",
    to: PAYMENT_ACCOUNT_PATH,
  }];
}

/** Checklist for a standalone event; every field lives on the event's edit screen. */
export function getEventChecklist(event: EventChecklistFields, payments?: PaymentReadiness): ChecklistItem[] {
  const edit = (field: string) => `/organizer/events/${event.id}/edit#field-${field}`;
  return [
    { key: "title", label: "Event title", done: filled(event.title), required: true, hint: "Give the event a name", to: edit("title") },
    { key: "dates", label: "Start and end dates", done: Boolean(event.startDate && event.endDate), required: true, hint: "Set when it starts and ends", to: edit("dates") },
    { key: "venue", label: "Venue", done: filled(event.venue), required: true, hint: "Pick a saved venue or type one in", to: edit("venue") },
    { key: "city", label: "City", done: filled(event.city), required: true, hint: "Choose the city", to: edit("city") },
    { key: "description", label: "Description", done: filled(event.description), required: false, hint: "Tell visitors what to expect", to: edit("description") },
    { key: "cover", label: "Cover image", done: filled(event.coverImageUrl), required: false, hint: "Events with their own picture get far more clicks; without one, visitors see a generic photo", to: edit("cover") },
    { key: "category", label: "Category", done: Boolean(event.categoryId ?? event.category?.id), required: false, hint: "Helps visitors find it in search", to: edit("category") },
    { key: "refund", label: "Refund policy", done: filled(event.refundPolicy), required: false, hint: "Say what happens if plans change", to: edit("refund") },
    ...paymentAccountItems(payments),
  ];
}

/** Checklist for an exhibition; fields live on its Details tab, tickets on its Tickets tab. */
export function getExhibitionChecklist(exhibition: Exhibition, canTakePaidOrders?: boolean): ChecklistItem[] {
  const hasPaidTickets = (exhibition.ticketTypes ?? []).some((ticket) => Number(ticket.price) > 0);
  const details = (field: string) => `/organizer/exhibitions/${exhibition.id}/details#field-${field}`;
  return [
    { key: "title", label: "Exhibition name", done: filled(exhibition.name), required: true, hint: "Give the exhibition a name", to: details("title") },
    { key: "dates", label: "Start and end dates", done: Boolean(exhibition.startDate && exhibition.endDate), required: true, hint: "Set when it starts and ends", to: details("dates") },
    { key: "venue", label: "Venue", done: filled(exhibition.venue), required: true, hint: "Pick a saved venue or type one in", to: details("venue") },
    { key: "city", label: "City", done: filled(exhibition.city), required: true, hint: "Choose the city", to: details("city") },
    { key: "description", label: "Description", done: filled(exhibition.description), required: false, hint: "Tell visitors and exhibitors what to expect", to: details("description") },
    { key: "cover", label: "Cover image", done: filled(exhibition.coverImageUrl), required: false, hint: "Events with their own picture get far more clicks; without one, visitors see a generic photo", to: details("cover") },
    { key: "category", label: "Category", done: filled(exhibition.category), required: false, hint: "Helps visitors find it in search", to: details("category") },
    { key: "tickets", label: "At least one ticket type", done: (exhibition.ticketTypes?.length ?? 0) > 0, required: false, hint: "Add tickets so visitors can book", to: `/organizer/exhibitions/${exhibition.id}/tickets` },
    { key: "refund", label: "Refund policy", done: filled(exhibition.refundPolicy), required: false, hint: "Say what happens if plans change", to: details("refund") },
    ...paymentAccountItems({ hasPaidTickets, canTakePaidOrders }),
  ];
}
