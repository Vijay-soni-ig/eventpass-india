import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export type StallOrderStatus = "NEW" | "PAID" | "HANDED_OVER" | "CANCELLED";
export interface StallShopItem { id: string; name: string; price: number; soldOut: boolean }
export interface StallOrderLine { name: string; price: number; quantity: number }

export interface VisitorShop {
  companyName: string;
  eventId: string;
  eventTitle: string;
  stallCodes: string[];
  day: "BEFORE" | "TODAY" | "OVER";
  selling: boolean;
  items: StallShopItem[];
  limits: { quantity: number; lines: number; total: number };
}

export interface VisitorOrder {
  number: number;
  status: StallOrderStatus;
  saidPaid: boolean;
  customerName: string;
  lines: StallOrderLine[];
  total: number;
  companyName: string;
  eventTitle: string;
  shopToken: string;
  pay: { upiUri: string; qrImage: string; upiId: string; payeeName: string } | null;
}

export function useVisitorShop(token: string | undefined) {
  return useQuery({ queryKey: ["stall-shop", token], queryFn: () => api.get<VisitorShop>(`/api/stall-shop/${encodeURIComponent(token!)}`), enabled: !!token, retry: 1 });
}

/** Looks again every few seconds until the stall is done with the order. */
export function useVisitorOrder(orderId: string | undefined) {
  return useQuery({
    queryKey: ["stall-order", orderId],
    queryFn: () => api.get<VisitorOrder>(`/api/stall-shop/order/${encodeURIComponent(orderId!)}`),
    enabled: !!orderId,
    retry: 1,
    refetchInterval: (query) => (query.state.data && ["HANDED_OVER", "CANCELLED"].includes(query.state.data.status) ? false : 6_000),
  });
}

const lastOrderKey = (token: string) => `exhibittix-stall-order:${token}`;
/** This phone's last order at a stall, so scanning the sign again leads back to it. */
export function readLastOrder(token: string): { id: string; number?: number } | null {
  try { return JSON.parse(localStorage.getItem(lastOrderKey(token)) ?? "null"); } catch { return null; }
}
export function saveLastOrder(token: string, id: string) {
  try { localStorage.setItem(lastOrderKey(token), JSON.stringify({ id })); } catch { /* private window: the page's own address still opens the order */ }
}
