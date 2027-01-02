import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { escapeCsvCell, formatIstDateTime } from "./csv";
import { visitorTotals } from "./platformVisitors";

/**
 * Every person with an account, for the platform admin. The Visitors, Exhibitors and Organizers lists each show one
 * side of the business; someone who only signed up is in none of them, but is here.
 */

export const USER_TYPES = ["visitor", "exhibitor", "organizer", "team"] as const;
export type UserListType = (typeof USER_TYPES)[number];
export const USER_STATUSES = ["active", "unconfirmed", "guest", "suspended"] as const;
export type UserListStatus = (typeof USER_STATUSES)[number];
export const MAX_USER_EXPORT_ROWS = 10_000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** ".invalid" addresses are not people: erased accounts, and the account that holds an organizer's nameless counter sales. */
const PEOPLE: Prisma.UserWhereInput = { NOT: { email: { endsWith: ".invalid" } } };

/** Records written when someone gets in to their account. */
const LOGIN_ACTIONS = ["auth.login", "auth.signup", "auth.google_signup", "auth.google_link", "auth.email_code_login", "auth.email_code_signup"];

export interface UserFilters {
  search?: string;
  type?: UserListType;
  status?: UserListStatus;
  /** Signed up in the last this many days. */
  joined?: number;
  tickets?: "some" | "none";
}

type StatusFields = { suspended: boolean; guestSince: Date | null; emailVerifiedAt: Date | null };

/** One status for each person, the one that matters most first. */
export function userStatus(user: StatusFields): UserListStatus {
  if (user.suspended) return "suspended";
  if (user.guestSince) return "guest";
  return user.emailVerifiedAt ? "active" : "unconfirmed";
}

const STATUS_WHERE: Record<UserListStatus, Prisma.UserWhereInput> = {
  suspended: { suspended: true },
  guest: { suspended: false, guestSince: { not: null } },
  unconfirmed: { suspended: false, guestSince: null, emailVerifiedAt: null },
  active: { suspended: false, guestSince: null, emailVerifiedAt: { not: null } },
};

const typeWhere = (type: UserListType): Prisma.UserWhereInput => (type === "team" ? { platformRole: { not: null } } : { platformRole: null, userType: type });

function usersWhere({ search, type, status, joined, tickets }: UserFilters): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [PEOPLE];
  if (search) and.push({ OR: [{ email: { contains: search, mode: "insensitive" } }, { fullName: { contains: search, mode: "insensitive" } }, { phone: { contains: search } }] });
  if (type) and.push(typeWhere(type));
  if (status) and.push(STATUS_WHERE[status]);
  // A guest account was made by an organizer's ticket sale: that is not a sign-up.
  if (joined) and.push({ guestSince: null, createdAt: { gte: new Date(Date.now() - joined * DAY_MS) } });
  if (tickets) and.push({ eventTickets: { [tickets]: {} } });
  return { AND: and };
}

const ROW = {
  id: true, fullName: true, email: true, phone: true, userType: true, platformRole: true, suspended: true, guestSince: true,
  emailVerifiedAt: true, createdAt: true, _count: { select: { eventTickets: true } },
} satisfies Prisma.UserSelect;

const NEWEST: Prisma.UserOrderByWithRelationInput[] = [{ createdAt: "desc" }, { id: "asc" }];

async function lastLogins(userIds: string[]): Promise<Map<string, Date>> {
  if (userIds.length === 0) return new Map();
  const rows = await prisma.auditLog.groupBy({ by: ["actorUserId"], where: { actorUserId: { in: userIds }, action: { in: LOGIN_ACTIONS } }, _max: { createdAt: true } });
  return new Map(rows.flatMap((row) => (row.actorUserId && row._max.createdAt ? [[row.actorUserId, row._max.createdAt] as const] : [])));
}

async function toRows(users: Prisma.UserGetPayload<{ select: typeof ROW }>[]) {
  const logins = await lastLogins(users.map((u) => u.id));
  return users.map((u) => ({
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    phone: u.phone,
    type: (u.platformRole ? "team" : u.userType) as UserListType,
    status: userStatus(u),
    ticketsCount: u._count.eventTickets,
    createdAt: u.createdAt,
    lastLoginAt: logins.get(u.id) ?? null,
  }));
}

export async function listUsers(filters: UserFilters, page: number, pageSize: number) {
  const where = usersWhere(filters);
  const withoutType = { ...filters, type: undefined };
  const [total, all, ...byType] = await prisma.$transaction([
    prisma.user.count({ where }),
    prisma.user.count({ where: usersWhere(withoutType) }),
    ...USER_TYPES.map((type) => prisma.user.count({ where: usersWhere({ ...withoutType, type }) })),
  ]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  const [users, newThisWeek] = await Promise.all([
    prisma.user.findMany({ where, select: ROW, orderBy: NEWEST, skip: (currentPage - 1) * pageSize, take: pageSize }),
    prisma.user.count({ where: usersWhere({ joined: 7 }) }),
  ]);
  const counts = { all, ...(Object.fromEntries(USER_TYPES.map((type, i) => [type, byType[i]])) as Record<UserListType, number>) };
  return { users: await toRows(users), total, page: currentPage, pageSize, counts, newThisWeek };
}

const TYPE_LABEL: Record<UserListType, string> = { visitor: "Visitor", exhibitor: "Exhibitor", organizer: "Organizer", team: "Admin team" };
const STATUS_LABEL: Record<UserListStatus, string> = { active: "Active", unconfirmed: "Email not confirmed", guest: "Guest", suspended: "Suspended" };

/** Everyone that matches, as CSV. Null when there are more than the export may hold. */
export async function usersCsv(filters: UserFilters): Promise<{ csv: string; count: number } | null> {
  const users = await prisma.user.findMany({ where: usersWhere(filters), select: ROW, orderBy: NEWEST, take: MAX_USER_EXPORT_ROWS + 1 });
  if (users.length > MAX_USER_EXPORT_ROWS) return null;
  const rows = await toRows(users);
  const lines = [
    ["Name", "Email", "Phone", "Role", "Status", "Tickets", "Joined (IST)", "Last login (IST)"],
    ...rows.map((u) => [u.fullName ?? "", u.email, u.phone ?? "", TYPE_LABEL[u.type], STATUS_LABEL[u.status], u.ticketsCount, formatIstDateTime(u.createdAt), formatIstDateTime(u.lastLoginAt)]),
  ].map((cells) => cells.map(escapeCsvCell).join(","));
  return { csv: "\uFEFF" + lines.join("\n"), count: rows.length };
}

export const findPerson = (id: string) => prisma.user.findFirst({ where: { AND: [{ id }, PEOPLE] } });

/** How the account began, from the terms the person accepted then. */
const SIGNUP_METHOD: Record<string, string> = { signup: "Email and password", google_signup: "Google", email_code_signup: "Email code", guest_account_opened: "Opened a ticket sent by an organizer" };

const METHOD_LABEL: Record<string, string> = { password: "Password", google: "Google", email_code: "Email code", "password+totp": "Password and authenticator code", "password+recovery_code": "Password and recovery code" };

export async function userDetail(id: string) {
  const user = await findPerson(id);
  if (!user) return null;
  const [rows, consent, totals, orders, organizers, business, exhibitorTeams, logs] = await Promise.all([
    prisma.user.findMany({ where: { id }, select: ROW }).then(toRows),
    prisma.consentRecord.findFirst({ where: { userId: id, purpose: "TERMS_AND_PRIVACY" }, orderBy: { acceptedAt: "asc" }, select: { source: true } }),
    visitorTotals([id]),
    prisma.eventTicketOrder.count({ where: { userId: id } }),
    prisma.organizerMembership.findMany({ where: { userId: id, status: "active" }, select: { role: true, organizer: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.exhibitorBusiness.findUnique({ where: { ownerId: id }, select: { id: true, companyName: true } }),
    prisma.exhibitorMembership.findMany({ where: { userId: id, status: "active", business: { ownerId: { not: id } } }, select: { business: { select: { id: true, companyName: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.auditLog.findMany({ where: { OR: [{ entityType: "User", entityId: id }, { actorUserId: id }] }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50, select: { id: true, action: true, actorUserId: true, createdAt: true, metadata: true, actorUser: { select: { fullName: true, email: true } } } }),
  ]);
  return {
    ...rows[0],
    suspendedReason: user.suspendedReason,
    suspendedAt: user.suspendedAt,
    emailVerifiedAt: user.emailVerifiedAt,
    termsAcceptedAt: user.termsAcceptedAt,
    twoStepOn: user.twoFactorEnabledAt !== null,
    signupMethod: consent ? (SIGNUP_METHOD[consent.source] ?? null) : null,
    totalSpent: totals.get(id)?.spent ?? 0,
    hasOrders: orders > 0,
    workspaces: [
      ...organizers.map((m) => ({ kind: "organizer" as const, id: m.organizer.id, name: m.organizer.name, owner: m.role === "owner" })),
      ...(business ? [{ kind: "exhibitor" as const, id: business.id, name: business.companyName, owner: true }] : []),
      ...exhibitorTeams.map((m) => ({ kind: "exhibitor" as const, id: m.business.id, name: m.business.companyName, owner: false })),
    ],
    activity: logs.map((log) => {
      const meta = (log.metadata && typeof log.metadata === "object" && !Array.isArray(log.metadata) ? log.metadata : {}) as Record<string, unknown>;
      // Only records about getting in carry these, and only the two that help: how, and from where.
      const auth = log.action.startsWith("auth.");
      return {
        id: log.id,
        action: log.action,
        createdAt: log.createdAt,
        method: auth && typeof meta.method === "string" ? (METHOD_LABEL[meta.method] ?? null) : null,
        ip: auth && typeof meta.ip === "string" && meta.ip ? meta.ip : null,
        by: log.actorUserId && log.actorUserId !== id ? (log.actorUser?.fullName ?? log.actorUser?.email ?? null) : null,
      };
    }),
  };
}
