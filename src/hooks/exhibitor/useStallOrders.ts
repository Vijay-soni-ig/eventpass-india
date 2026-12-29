import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { StallOrderLine, StallOrderStatus, StallShopItem } from "@/hooks/useStallShop";

export interface StallPlace {
  eventId: string;
  eventTitle: string;
  startDate: string | null;
  endDate: string | null;
  day: "BEFORE" | "TODAY" | "OVER";
  exhibitorBusinessId: string;
  companyName: string | null;
  stallCodes: string[];
  canManage: boolean;
}
export interface StallSettings { open: boolean; upiId: string | null; payeeName: string | null; items: StallShopItem[]; maxItems: number; sign: { link: string; qrImage: string } }
export interface StallOrderRow { id: string; number: number; status: StallOrderStatus; customerName: string; lines: StallOrderLine[]; total: number; saidPaid: boolean; createdAt: string }
export interface StallOrderList { waiting: StallOrderRow[]; paid: StallOrderRow[]; done: StallOrderRow[]; sold: { orders: number; total: number } }

type Place = Pick<StallPlace, "eventId" | "exhibitorBusinessId">;
const ids = ({ eventId, exhibitorBusinessId }: Place) => ({ eventId, exhibitorBusinessId });
const settingsKey = (place: Place) => ["stall-orders", "settings", place.eventId, place.exhibitorBusinessId];
const ordersKey = (place: Place) => ["stall-orders", "orders", place.eventId, place.exhibitorBusinessId];

export const useStallPlaces = () => useQuery({ queryKey: ["stall-orders", "places"], queryFn: () => api.get<{ places: StallPlace[] }>("/api/exhibitor/stall-shop").then((r) => r.places) });
export const useStallSettings = (place: Place) => useQuery({ queryKey: settingsKey(place), queryFn: () => api.get<StallSettings>(`/api/exhibitor/stall-shop/place?${new URLSearchParams(ids(place))}`) });
export const useStallOrderList = (place: Place) => useQuery({ queryKey: ordersKey(place), queryFn: () => api.get<StallOrderList>(`/api/exhibitor/stall-shop/orders?${new URLSearchParams(ids(place))}`), refetchInterval: 8_000 });

function useChange<T>(key: readonly unknown[], run: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient();
  // After a refusal the list on screen is old too.
  return useMutation({ mutationFn: run, onSettled: () => queryClient.invalidateQueries({ queryKey: key }) });
}
export const useSaveStallSettings = (place: Place) => useChange(settingsKey(place), (input: { open: boolean; upiId: string; payeeName: string }) => api.put("/api/exhibitor/stall-shop/place", { ...ids(place), ...input }));
export const useSaveItem = (place: Place) => useChange(settingsKey(place), ({ id, ...input }: { id?: string; name: string; price: number }) => (id ? api.patch(`/api/exhibitor/stall-shop/items/${id}`, input) : api.post("/api/exhibitor/stall-shop/items", { ...ids(place), ...input })));
export const useSoldOut = (place: Place) => useChange(settingsKey(place), ({ id, soldOut }: { id: string; soldOut: boolean }) => api.patch(`/api/exhibitor/stall-shop/items/${id}`, { soldOut }));
export const useRemoveItem = (place: Place) => useChange(settingsKey(place), (id: string) => api.delete(`/api/exhibitor/stall-shop/items/${id}`));
export const useMoveOrder = (place: Place) => useChange(ordersKey(place), ({ id, from, to }: { id: string; from: StallOrderStatus; to: StallOrderStatus }) => api.post(`/api/exhibitor/stall-shop/orders/${id}`, { from, to }));
