import type { Permission } from "@/lib/permissions";

/** One tick box. It grants every permission listed; the server decides what they unlock. */
export interface PermissionOption {
  id: string;
  label: string;
  permissions: Permission[];
}

export interface PermissionGroup {
  title: string;
  options: PermissionOption[];
}

const option = (label: string, ...permissions: string[]): PermissionOption => ({
  id: permissions.join(","),
  label,
  permissions: permissions as Permission[],
});

export const ORGANIZER_PERMISSION_GROUPS: PermissionGroup[] = [
  { title: "Events and exhibitions", options: [
    option("View", "event:view", "exhibition:view", "venue:view"),
    option("Create and edit", "event:create", "event:update", "exhibition:create", "exhibition:update"),
    option("Delete", "event:delete", "exhibition:delete"),
    option("Manage venues", "venue:manage"),
  ] },
  { title: "Tickets and stalls", options: [
    option("Manage ticket types", "ticketType:manage"),
    option("Sell at the counter and give guest tickets", "ticket:sell"),
    option("Manage stalls", "stall:manage"),
    option("View bookings", "booking:view"),
  ] },
  { title: "Registrations", options: [
    option("View registrations", "registration:view"),
    option("Manage registrations", "registration:manage"),
  ] },
  { title: "Exhibitors", options: [
    option("View exhibitors", "exhibitionExhibitor:view", "eventExhibitor:view"),
    option("Approve and manage exhibitors", "exhibitionExhibitor:manage", "eventExhibitor:manage"),
  ] },
  { title: "Money", options: [
    option("View payments", "payment:view"),
    option("Refund and manage payments", "payment:manage"),
  ] },
  { title: "Check-in", options: [
    option("Scan tickets", "scanner:use"),
    option("Override check-in refusals", "checkin:override"),
  ] },
  { title: "Leads", options: [
    option("View leads", "lead:view"),
    option("Edit leads", "lead:manage"),
    option("Export leads", "lead:export"),
    option("Lead reports", "lead:analytics"),
  ] },
  { title: "WhatsApp campaigns", options: [
    option("View campaigns", "whatsappCampaign:view"),
    option("Create and send campaigns", "whatsappCampaign:manage"),
  ] },
  { title: "Workspace", options: [
    option("Edit organizer profile", "organizerProfile:manage"),
    option("Edit gallery", "organizerGallery:manage"),
    option("View dashboard", "dashboard:view"),
    option("Customise dashboard", "dashboard:manage"),
  ] },
  { title: "Team", options: [
    option("View team", "organizerMember:view"),
    option("Invite and manage team", "organizerMember:manage"),
  ] },
];

export const EXHIBITOR_PERMISSION_GROUPS: PermissionGroup[] = [
  { title: "Business", options: [
    option("View business profile", "exhibitorBusiness:view"),
    option("Edit business profile", "exhibitorBusiness:manage"),
    option("View payments", "exhibitorPayment:view"),
  ] },
  { title: "Exhibitions and stalls", options: [
    option("View participations", "exhibitionExhibitor:view", "eventExhibitor:view"),
    option("Apply, book stalls and manage", "exhibitionExhibitor:manage", "eventExhibitor:manage"),
  ] },
  { title: "Documents", options: [
    option("View documents", "document:view"),
    option("Upload and delete documents", "document:manage"),
  ] },
  { title: "Leads", options: [
    option("Capture leads", "lead:capture"),
    option("View leads", "lead:view"),
    option("Edit leads", "lead:manage"),
    option("Export leads", "lead:export"),
  ] },
  { title: "Check-in", options: [
    option("Scan tickets", "scanner:use"),
    option("Override check-in refusals", "checkin:override"),
  ] },
  { title: "Dashboard", options: [
    option("View dashboard", "dashboard:view"),
    option("Customise dashboard", "dashboard:manage"),
  ] },
  { title: "Team", options: [
    option("View team", "exhibitorMember:view"),
    option("Invite and manage team", "exhibitorMember:manage"),
  ] },
];

export function samePermissions(a: Permission[], b: Permission[]): boolean {
  return a.length === b.length && a.every((permission) => b.includes(permission));
}

export function toggleOption(current: Permission[], option: PermissionOption, on: boolean): Permission[] {
  const rest = current.filter((permission) => !option.permissions.includes(permission));
  return on ? [...rest, ...option.permissions] : rest;
}
