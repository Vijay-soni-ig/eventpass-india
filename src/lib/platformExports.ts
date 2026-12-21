import { api } from "@/lib/apiClient";
import { fetchAllPages } from "@/lib/fetchAllPages";
import { downloadCsv, toCsv } from "@/lib/csv";
import type { PlatformAuditLog, PlatformOrganizer, PlatformOrganizerPage } from "@/hooks/platform/usePlatformAdmin";

const today = () => new Date().toISOString().slice(0, 10);

/** Every organizer that matches the filters on screen, as a CSV (up to 2,000). */
export async function exportOrganizersCsv(params: URLSearchParams): Promise<number> {
  const { items } = await fetchAllPages<PlatformOrganizer>(async (page) => {
    const q = new URLSearchParams(params);
    q.set("page", String(page));
    q.set("limit", "100");
    const res = await api.get<PlatformOrganizerPage>(`/api/platform/organizers?${q.toString()}`);
    return { items: res.organizers, total: res.total };
  }, 20);
  const csv = toCsv(
    items.map((o) => ({
      name: o.name, contact: o.contact?.name ?? "", email: o.contact?.email ?? "", phone: o.contact?.phone ?? "",
      kyc: o.kycStatus, suspended: o.suspended ? "yes" : "no", plan: o.subscription?.planName ?? "", plan_status: o.subscription?.status ?? "",
      exhibitions: o._count.exhibitions, ticket_revenue: o.ticketRevenue ?? 0, stall_revenue: o.stallRevenue ?? 0, joined: o.createdAt,
    })),
    [
      { key: "name", label: "Organizer" }, { key: "contact", label: "Contact" }, { key: "email", label: "Email" }, { key: "phone", label: "Phone" },
      { key: "kyc", label: "KYC" }, { key: "suspended", label: "Suspended" }, { key: "plan", label: "Plan" }, { key: "plan_status", label: "Plan status" },
      { key: "exhibitions", label: "Exhibitions" }, { key: "ticket_revenue", label: "Ticket revenue" }, { key: "stall_revenue", label: "Stall revenue" }, { key: "joined", label: "Joined" },
    ],
  );
  downloadCsv(`organizers-${today()}.csv`, csv);
  return items.length;
}

/** Audit log rows that match the filters on screen, as a CSV (up to 2,000, newest first). */
export async function exportAuditLogsCsv(params: URLSearchParams): Promise<number> {
  const { items } = await fetchAllPages<PlatformAuditLog>(async (page) => {
    const q = new URLSearchParams(params);
    q.set("page", String(page));
    q.set("pageSize", "100");
    const res = await api.get<{ logs: PlatformAuditLog[]; total: number }>(`/api/platform/audit-logs?${q.toString()}`);
    return { items: res.logs, total: res.total };
  }, 20);
  const csv = toCsv(
    items.map((l) => ({ time: l.createdAt, actor: l.actorUser?.email ?? "system", action: l.action, entity: l.entityType, entity_id: l.entityId ?? "", details: l.metadata ? JSON.stringify(l.metadata) : "" })),
    [{ key: "time", label: "Time" }, { key: "actor", label: "Actor" }, { key: "action", label: "Action" }, { key: "entity", label: "Entity" }, { key: "entity_id", label: "Entity ID" }, { key: "details", label: "Details" }],
  );
  downloadCsv(`audit-logs-${today()}.csv`, csv);
  return items.length;
}
