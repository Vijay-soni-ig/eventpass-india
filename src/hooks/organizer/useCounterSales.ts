import { useMemo } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { BookTotal, CounterTicketType, GuestReason, PayMethod, SaleKind, SaleLine } from "@/lib/counterSale";
import { DEFAULT_SEAT_LAYOUT, withSeatStates, type MapSeat, type SeatLayout } from "@/lib/seatMap";

const URL = "/api/organizer/counter-sales";
const key = (eventId: string, ...rest: unknown[]) => ["counter-sales", eventId, ...rest];

export interface CounterSetup {
  event: { id: string; title: string; startDate: string | null; endDate: string | null; timezone: string; asksVisitDate: boolean };
  closed: { code: string; message: string } | null;
  access: { sell: boolean; seeAll: boolean };
  ticketTypes: CounterTicketType[];
  seats: MapSeat[];
  layout: SeatLayout;
}

export interface CounterTicket { id: string; code: string; status: "ACTIVE" | "USED" | "CANCELLED" | "REFUNDED"; typeName: string; seatLabel: string | null; qrImage: string | null }
export interface CounterSale {
  id: string; eventId: string; eventTitle: string; kind: SaleKind; method: PayMethod | null; reference: string | null; guestReason: GuestReason | null; note: string | null;
  soldBy: string | null; soldAt: string; orderRef: string; currency: string; total: number; returned: number;
  attendeeName: string; attendeeEmail: string | null; attendeePhone: string | null; visitDate: string | null;
  canUndo: boolean; undoUntil: string | null; tickets: CounterTicket[];
}

export interface CounterSaleInput {
  eventId: string; kind: SaleKind; lines: SaleLine[];
  attendeeName?: string; attendeeEmail?: string; attendeePhone?: string; visitDate?: string;
  method?: PayMethod; reference?: string; guestReason?: GuestReason; note?: string;
}

/** The hall and the tickets as they are now. The hall is loaded once; what is sold comes every few seconds. */
export function useCounter(eventId: string) {
  const setup = useQuery({
    queryKey: key(eventId, "setup"),
    queryFn: () => api.get<CounterSetup>(`${URL}/setup?eventId=${encodeURIComponent(eventId)}`),
    enabled: Boolean(eventId),
    // Loaded again when the page is opened anew, never under the seller's hands.
    refetchOnWindowFocus: false,
    retry: false,
  });
  const state = useQuery({
    queryKey: key(eventId, "state"),
    queryFn: () => api.get<{ states: string; remaining: Record<string, number> }>(`${URL}/state?eventId=${encodeURIComponent(eventId)}`),
    enabled: Boolean(eventId) && setup.isSuccess && !setup.data.closed && setup.data.access.sell,
    refetchInterval: 5000,
  });
  const { data } = setup;
  const fresh = state.data;
  const seats = useMemo(() => {
    if (!data) return [];
    // Another number of seats: the hall itself changed, and the letters no longer say which seat is which.
    return fresh && fresh.states.length === data.seats.length ? withSeatStates(data.seats, fresh.states) : data.seats;
  }, [data, fresh]);
  const ticketTypes = useMemo(() => (data?.ticketTypes ?? []).map((type) => ({ ...type, remaining: fresh?.remaining[type.id] ?? type.remaining })), [data, fresh]);
  const layout = useMemo(() => ({ ...DEFAULT_SEAT_LAYOUT, ...data?.layout }), [data?.layout]);
  return { setup, seats, ticketTypes, layout, hallChanged: Boolean(data && fresh && fresh.states.length !== data.seats.length), offline: state.isError };
}

/** Everything a sale changes: the hall, what is left, and the book. */
function useAfterSale(eventId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: key(eventId, "state") });
    void queryClient.invalidateQueries({ queryKey: key(eventId, "book") });
    void queryClient.invalidateQueries({ queryKey: ["event-seats", "organizer-map", eventId] });
    void queryClient.invalidateQueries({ queryKey: ["event-tickets", "organizer", eventId] });
  };
}

export function useMakeSale(eventId: string) {
  const queryClient = useQueryClient();
  const done = useAfterSale(eventId);
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: CounterSaleInput; idempotencyKey: string }) => api.post<{ sale: CounterSale }>(URL, input, { "Idempotency-Key": idempotencyKey }).then((r) => r.sale),
    onSuccess: (sale) => queryClient.setQueryData(key(eventId, "sale", sale.id), sale),
    onSettled: done,
  });
}

export function useUndoSale(eventId: string) {
  const queryClient = useQueryClient();
  const done = useAfterSale(eventId);
  return useMutation({
    mutationFn: ({ saleId, ticketId }: { saleId: string; ticketId?: string }) => api.post<{ returned: number; sale: CounterSale }>(`${URL}/${saleId}/undo`, ticketId ? { ticketId } : {}),
    onSuccess: ({ sale }) => queryClient.setQueryData(key(eventId, "sale", sale.id), sale),
    onSettled: done,
  });
}

export function useCounterSale(eventId: string, saleId: string | null) {
  return useQuery({
    queryKey: key(eventId, "sale", saleId),
    queryFn: () => api.get<{ sale: CounterSale }>(`${URL}/${saleId}`).then((r) => r.sale),
    enabled: Boolean(saleId),
  });
}

export interface CounterBook {
  seeAll: boolean; page: number; pageSize: number; total: number;
  sales: Array<{ id: string; kind: SaleKind; method: PayMethod | null; guestReason: GuestReason | null; createdAt: string; orderRef: string; currency: string; total: number; returned: number; quantity: number; live: number; soldBy: string | null; attendeeName: string; seats: string | null; types: string | null }>;
  totals: BookTotal[];
}

export function useCounterBook(eventId: string, query: { page: number; q: string; day: string }) {
  return useQuery({
    queryKey: key(eventId, "book", query),
    queryFn: () => {
      const params = new URLSearchParams({ eventId, page: String(query.page) });
      if (query.q) params.set("q", query.q);
      if (query.day) params.set("day", query.day);
      return api.get<CounterBook>(`${URL}?${params}`);
    },
    enabled: Boolean(eventId),
    placeholderData: keepPreviousData,
  });
}

export const counterTicketsPdf = (saleId: string) => `${URL}/${saleId}/tickets.pdf`;
