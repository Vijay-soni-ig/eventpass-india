import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/apiClient";

/** One seat of a booking with friends. */
export interface GroupSeat {
  id: string;
  section: string;
  row: string;
  number: string;
  accessible: boolean;
  /** Set on a companion seat: the wheelchair seat it goes with. */
  companionOf: string | null;
  limitedView: boolean;
  ticketTypeName: string;
  price: number;
  currency: string;
  /** "paying": someone is at the checkout with it right now. */
  state: "free" | "paying" | "taken";
  mine: boolean;
  /** The first name of who has it; only for someone who is signed in. */
  name: string | null;
}

export interface SeatGroup {
  status: "open" | "complete" | "ended" | "not_on_sale";
  expiresAt: string;
  keepUntil: string;
  waitingForFirst: boolean;
  startedByMe: boolean;
  starterName: string | null;
  event: { id: string; title: string; startDate: string | null; endDate: string | null; startTime: string | null; venue: string | null; city: string | null; coverImageUrl: string | null };
  seats: GroupSeat[];
}

export interface MySeatGroup { token: string; expiresAt: string; eventId: string; eventTitle: string }

const MINE = ["seat-groups", "mine"];

/** A booking with friends behind its link, asked again every few seconds while it is open. */
export function useSeatGroup(token: string | undefined) {
  return useQuery({
    queryKey: ["seat-groups", "link", token],
    queryFn: () => api.get<{ group: SeatGroup }>(`/api/seat-groups/${encodeURIComponent(token!)}`).then((answer) => answer.group),
    enabled: !!token,
    refetchInterval: ({ state }) => (state.data?.status === "open" ? 5000 : false),
    refetchOnWindowFocus: "always",
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

/** The bookings with friends this visitor started that are still open. */
export function useMySeatGroups(enabled: boolean) {
  return useQuery({ queryKey: MINE, queryFn: () => api.get<{ groups: MySeatGroup[] }>("/api/seat-groups/mine").then((answer) => answer.groups), enabled, retry: false });
}

export const startSeatGroup = (eventId: string, seatIds: string[]) => api.post<{ token: string }>("/api/seat-groups", { eventId, seatIds });
export const endSeatGroup = (token: string) => api.post(`/api/seat-groups/${encodeURIComponent(token)}/end`);

/**
 * The seats as people take them: a companion seat goes with its wheelchair seat, for one person to buy both.
 * Each unit is as busy as its busiest seat.
 */
export function groupUnits(seats: GroupSeat[]): GroupSeat[][] {
  const ids = new Set(seats.map((seat) => seat.id));
  return seats
    .filter((seat) => !seat.companionOf || !ids.has(seat.companionOf))
    .map((seat) => [seat, ...seats.filter((other) => other.companionOf === seat.id && other.state === seat.state)])
    .concat(seats.filter((seat) => seat.companionOf && ids.has(seat.companionOf) && seats.find((other) => other.id === seat.companionOf)!.state !== seat.state).map((seat) => [seat]));
}
