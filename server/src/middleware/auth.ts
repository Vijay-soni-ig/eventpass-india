import { NextFunction, Request, Response } from "express";
import { verifyToken } from "../lib/jwt";
import { validateAuthSession } from "../lib/authSession";
import { prisma } from "../lib/prisma";
import { hasAnyOrganizerMembership, hasAnyExhibitorMembership } from "../lib/access";
import { adminTwoFactorRequired } from "../lib/twoFactor";
import { isPlatformStaffRole, platformRoleMayAccess } from "../lib/platformRoles";
import type { User } from "@prisma/client";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}


/**
 * Best-effort authentication for public flows. Invalid/missing credentials do
 * not block the request; a valid session simply lets the route associate the
 * action with the authenticated user. Authorization remains explicit in the
 * route that needs it.
 */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
  if (!token) return next();
  try {
    const payload = verifyToken(token);
    const sessionValid = await validateAuthSession(payload.userId, payload.jti, token);
    if (!sessionValid) return next();
    const user = await prisma.user.findUnique({ where: { id: payload.userId } });
    if (user && !user.suspended) req.user = user;
  } catch {
    // Public endpoint: malformed/expired optional credentials are ignored.
  }
  next();
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;

  if (!token) {
    return res.status(401).json({ error: "Not authenticated" });
  }

  try {
    const payload = verifyToken(token);
    const sessionValid = await validateAuthSession(payload.userId, payload.jti, token);
    if (!sessionValid) {
      return res.status(401).json({ error: "Session is invalid or has expired" });
    }
    const user = await prisma.user.findUnique({ where: { id: payload.userId } });
    if (!user) {
      return res.status(401).json({ error: "Not authenticated" });
    }
    if (user.suspended) {
      return res.status(403).json({ error: "This account has been suspended" });
    }
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

export async function requireOrganizerAccess(req: Request, res: Response, next: NextFunction) {
  if (await hasAnyOrganizerMembership(req.user!.id)) {
    return next();
  }

  // Preserve the first-time organizer bootstrap endpoint. The endpoint
  // creates the organizer membership itself; workspace access remains gated
  // separately by OrganizerWorkspaceGate/onboarding.
  if (req.method === "POST" && req.baseUrl === "/api/exhibitions" && req.path === "/") {
    return next();
  }

  if (req.method === "GET" && req.baseUrl === "/api/bookings" && req.path === "/tickets") {
    return next();
  }

  return res.status(403).json({ error: "Organizer access required" });
}

export async function requireExhibitorBusinessAccess(req: Request, res: Response, next: NextFunction) {
  if (await hasAnyExhibitorMembership(req.user!.id)) {
    return next();
  }

  if (req.method === "POST" && req.baseUrl === "/api/exhibitor/participations" && req.path === "/") {
    return next();
  }

  if (
    req.user!.userType === "exhibitor" &&
    req.baseUrl === "/api/business" &&
    // GET / answers "no business yet" (business: null) instead of an error for a new account.
    ((req.method === "GET" && req.path === "/") || (req.method === "PUT" && req.path === "/") || (req.method === "POST" && req.path === "/logo"))
  ) {
    return next();
  }

  return res.status(403).json({ error: "Exhibitor access required" });
}

export async function requireExhibitorBusinessBootstrapAccess(req: Request, res: Response, next: NextFunction) {
  if (await hasAnyExhibitorMembership(req.user!.id)) {
    return next();
  }
  if (req.user!.userType === "exhibitor") {
    return next();
  }
  return res.status(403).json({ error: "Exhibitor access required" });
}

export function requirePlatformAdmin(req: Request, res: Response, next: NextFunction) {
  const role = req.user?.platformRole;
  if (role !== "super_admin") {
    // Support and finance staff pass only where lib/platformRoles allows their role to read or change.
    const path = req.originalUrl.split("?")[0].replace(/^\/api\/platform/, "") || "/";
    if (!isPlatformStaffRole(role) || !req.originalUrl.startsWith("/api/platform") || !platformRoleMayAccess(role, req.method, path, req.user!.platformPermissions)) {
      return res.status(403).json({ error: "Platform admin access required" });
    }
  }
  // Launch setting: administrators must have a second factor before they can use the control plane.
  if (adminTwoFactorRequired() && !req.user!.twoFactorEnabledAt) {
    return res.status(403).json({ error: "Turn on two-factor sign-in to use the admin area.", code: "ADMIN_2FA_REQUIRED" });
  }
  next();
}
