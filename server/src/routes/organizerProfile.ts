import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import type { User } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { uploadOrganizerLogo, uploadOrganizerCover, fileUrl, handleUpload } from "../middleware/upload";
import { profileMutationRateLimit, uploadRateLimit } from "../middleware/rateLimit";
import { hasAnyOrganizerMembership } from "../lib/access";
import { can, organizerCan } from "../lib/permissions";
import { resolveOrganizerId } from "../lib/organizer";
import { logAudit } from "../lib/audit";
import { isOrganizerActivationComplete } from "../lib/onboarding";
import { generateFollowerNotifications } from "../lib/notificationService";
import { httpUrlOrEmpty } from "../lib/httpUrl";
import { deleteStoredFile, privateStoredFileReference } from "../lib/storage";

// Phase 22.1 — organizer self-service public profile management. Mirrors
// routes/business.ts's resolveManageableBusinessId pattern exactly: a
// member with the wrong role (e.g. scanner) is denied outright, never
// silently handed a freshly bootstrapped organizer as a side-channel.
//
// Reading and every change go through profileOrganizer(), so the page always
// saves to the organizer it showed. (Reading used to take the first membership
// in no fixed order while saving took the first one the user could manage: a
// person in two organizers could see one and overwrite the other with it.)
async function profileOrganizer(user: User): Promise<{ organizerId: string; canManage: boolean } | null> {
  const memberships = await prisma.organizerMembership.findMany({
    where: { userId: user.id, status: "active", organizer: { suspended: false } },
    select: { organizerId: true, role: true, customPermissions: true },
    orderBy: [{ createdAt: "asc" }, { organizerId: "asc" }],
  });
  const manageable = memberships.find((membership) => organizerCan(membership, "organizerProfile:manage"));
  if (manageable) return { organizerId: manageable.organizerId, canManage: true };
  return memberships[0] ? { organizerId: memberships[0].organizerId, canManage: false } : null;
}

async function resolveManageableOrganizerId(user: User): Promise<{ organizerId: string } | { error: string }> {
  const resolved = await profileOrganizer(user);
  if (resolved?.canManage) return { organizerId: resolved.organizerId };
  if (resolved || (await hasAnyOrganizerMembership(user.id))) {
    return { error: "You do not have permission to manage this organizer's profile" };
  }
  return { organizerId: await resolveOrganizerId(user.id) };
}

async function requireProfileManageBeforeUpload(req: Request, res: Response, next: NextFunction) {
  try {
    const resolved = await resolveManageableOrganizerId(req.user!);
    if ("error" in resolved) return res.status(403).json({ error: resolved.error });
    return next();
  } catch (error) {
    return next(error);
  }
}

const RESERVED_SLUGS = new Set([
  "admin", "api", "public", "organizer", "organizers", "exhibitor", "exhibitors",
  "platform", "auth", "login", "signup", "dashboard", "settings", "uploads",
]);

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const slugSchema = z
  .string()
  .min(3)
  .max(50)
  .refine((s) => SLUG_PATTERN.test(s), "Slug must be lowercase letters, numbers, and hyphens only")
  .refine((s) => !RESERVED_SLUGS.has(s), "This slug is reserved");

const ALLOWED_URL_PREFIXES = ["http://", "https://"];
const BLOCKED_URL_PREFIXES = ["javascript:", "data:", "vbscript:"];

const safeUrlSchema = z.string().refine((url) => {
  const lower = url.trim().toLowerCase();
  if (BLOCKED_URL_PREFIXES.some((p) => lower.startsWith(p))) return false;
  return ALLOWED_URL_PREFIXES.some((p) => lower.startsWith(p));
}, "URL must start with http:// or https://");

const router = Router();

router.use(requireAuth, requireOrganizerAccess);

// Bank/tax identifiers are only returned to a caller who can also manage the
// profile (owner/admin) — mirrors business.ts's identical BANK_AND_TAX_FIELDS
// redaction for a lower-privilege organizer member (e.g. scanner) viewing
// their own organizer's profile in the dashboard.
const BANK_AND_TAX_FIELDS = ["bankAccountName", "bankAccountNumber", "bankIfsc", "gst", "pan"] as const;

router.get("/", async (req, res) => {
  const resolved = await profileOrganizer(req.user!);
  const organizer = resolved
    ? await prisma.organizer.findUnique({
        where: { id: resolved.organizerId },
        include: {
          socialLinks: { orderBy: { sortOrder: "asc" } },
          onboardingProfile: true,
          _count: { select: { follows: true } },
        },
      })
    : null;

  if (organizer && !resolved?.canManage) {
    for (const field of BANK_AND_TAX_FIELDS) {
      (organizer as Record<string, unknown>)[field] = null;
    }
  }

  res.json({ organizer, canManage: resolved?.canManage ?? false });
});

const locationText = /^[\p{L}\p{M}0-9][\p{L}\p{M}0-9 .,'’()&/-]*$/u;

// Private business details (never in the public organizer response). Required to finish onboarding, so the
// organizer must be able to set them themselves. An empty string clears the value.
const noControlChars = (value: string) => ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
const businessType = z
  .string()
  .trim()
  .max(100)
  .refine((v) => v === "" || v.length >= 2, "Business type is too short")
  .refine(noControlChars, "Business type contains unsupported characters");
const businessAddress = z
  .string()
  .trim()
  .max(300)
  .refine((v) => v === "" || v.length >= 5, "Enter the full business address")
  .refine(noControlChars, "Address contains unsupported characters");

const optionalLocation = (label: string) =>
  z
    .string()
    .trim()
    .max(100)
    .refine((v) => v === "" || locationText.test(v), `${label} contains unsupported characters`)
    .optional();

const DISCOVERY_SOURCES = ["google", "instagram", "facebook", "linkedin", "youtube", "friend_or_referral", "event_or_exhibition", "other"] as const;
const EVENT_FREQUENCIES = ["one_time", "monthly", "weekly", "daily", "seasonal", "annual"] as const;
const EVENT_SIZES = ["1_50", "51_100", "101_500", "501_1000", "1000_plus"] as const;

const organizerName = z
  .string()
  .trim()
  .min(2)
  .max(200)
  .refine(noControlChars, "Organization name contains unsupported characters");

const upsertSchema = z.object({
  name: organizerName.optional(),
  businessType: businessType.optional(),
  address: businessAddress.optional(),
  description: z.string().max(2000).optional(),
  website: httpUrlOrEmpty(500).optional(),
  // The profile form sends every field, so an empty value must mean "not set" rather than fail validation:
  // a new organizer has no slug and may not have filled in every location field yet.
  city: optionalLocation("City"),
  state: optionalLocation("State / province"),
  country: optionalLocation("Country"),
  publicEmail: z.string().email().optional().or(z.literal("")),
  publicPhone: z.string().max(30).optional(),
  publicProfileEnabled: z.boolean().optional(),
  brandPrimaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  brandSecondaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  discoverySources: z.array(z.enum(DISCOVERY_SOURCES)).max(DISCOVERY_SOURCES.length).optional(),
  eventFrequency: z.enum(EVENT_FREQUENCIES).nullable().optional(),
  typicalEventSize: z.enum(EVENT_SIZES).nullable().optional(),
  insightsSkipped: z.boolean().optional(),
  // An empty slug means "none chosen yet", so it is ignored; a non-empty one still gets its precise error message.
  slug: z.preprocess((value) => (value === "" ? undefined : value), slugSchema.optional()),
});

router.put("/", profileMutationRateLimit, async (req, res) => {
  const parsed = upsertSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }

  const resolved = await resolveManageableOrganizerId(req.user!);
  if ("error" in resolved) return res.status(403).json({ error: resolved.error });

  const {
    name,
    publicEmail,
    businessType: businessTypeInput,
    address: addressInput,
    city,
    state,
    country,
    slug,
    discoverySources,
    eventFrequency,
    typicalEventSize,
    insightsSkipped,
    ...rest
  } = parsed.data;
  const data = {
    ...rest,
    ...(name !== undefined ? { name } : {}),
    // An empty slug means "no slug chosen yet" and leaves any existing one alone; empty locations clear the field.
    ...(slug ? { slug } : {}),
    ...(city !== undefined ? { city: city || null } : {}),
    ...(state !== undefined ? { state: state || null } : {}),
    ...(country !== undefined ? { country: country || null } : {}),
    ...(publicEmail !== undefined ? { publicEmail: publicEmail || null } : {}),
    ...(businessTypeInput !== undefined ? { businessType: businessTypeInput || null } : {}),
    ...(addressInput !== undefined ? { address: addressInput || null } : {}),
  };
  const onboardingDataProvided =
    discoverySources !== undefined ||
    eventFrequency !== undefined ||
    typicalEventSize !== undefined ||
    insightsSkipped !== undefined;

  try {
    const before = await prisma.organizer.findUniqueOrThrow({ where: { id: resolved.organizerId } });
    // The public page lives at /organizers/<slug>; turning it on without one would publish a page nobody can open.
    const publicAfter = data.publicProfileEnabled ?? before.publicProfileEnabled;
    if (publicAfter && !(slug || before.slug)) {
      return res.status(400).json({ error: "Choose a public URL before making the profile public" });
    }
    const updatedOrganizer = await prisma.$transaction(async (tx) => {
      const updated = await tx.organizer.update({ where: { id: resolved.organizerId }, data });

      // Activation is a one-time gate. Keep it on Organizer rather than the
      // optional-insights profile so required setup does not create an
      // insights record before the organizer supplies those optional answers.
      const activationComplete = isOrganizerActivationComplete(updated);

      if (activationComplete && !updated.onboardingActivatedAt) {
        await tx.organizer.update({ where: { id: resolved.organizerId }, data: { onboardingActivatedAt: new Date() } });
      }

      if (onboardingDataProvided) {
        await tx.organizerOnboardingProfile.upsert({
          where: { organizerId: resolved.organizerId },
          create: {
            organizerId: resolved.organizerId,
            ...(discoverySources !== undefined ? { discoverySources } : {}),
            ...(eventFrequency !== undefined ? { eventFrequency } : {}),
            ...(typicalEventSize !== undefined ? { typicalEventSize } : {}),
            ...(insightsSkipped === true ? { skippedAt: new Date() } : {}),
          },
          update: {
            ...(discoverySources !== undefined ? { discoverySources } : {}),
            ...(eventFrequency !== undefined ? { eventFrequency } : {}),
            ...(typicalEventSize !== undefined ? { typicalEventSize } : {}),
            ...(insightsSkipped === true
              ? { skippedAt: new Date() }
              : insightsSkipped === false ||
                  discoverySources !== undefined ||
                  eventFrequency !== undefined ||
                  typicalEventSize !== undefined
                ? { skippedAt: null }
                : {}),
          },
        });
      }
      return updated;
    });
    const organizer = await prisma.organizer.findUniqueOrThrow({
      where: { id: resolved.organizerId },
      include: {
        socialLinks: { orderBy: { sortOrder: "asc" } },
        onboardingProfile: true,
        _count: { select: { follows: true } },
      },
    });
    await logAudit({
      actorUserId: req.user!.id,
      action: "organizer.profile_updated",
      entityType: "Organizer",
      entityId: resolved.organizerId,
      metadata: { changedFields: [...Object.keys(data), ...(onboardingDataProvided ? ["onboardingProfile"] : [])] },
    });
    await notifyFollowersOfProfileChange(before, organizer);
    res.json({ organizer });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ error: "This slug is already taken" });
    }
    throw err;
  }
});

// Phase 22.3 — ORGANIZER_PROFILE_UPDATED fires only when a field a public
// visitor can actually see changes (description/website/location), only
// while the profile is publicly visible, and only if a slug exists to link
// to (the public profile route is slug-only — see routes/public.ts). Never
// fires for private/internal fields (gst/pan/bank*/suspended/etc — those
// aren't even in this route's upsertSchema to begin with).
async function notifyFollowersOfProfileChange(
  before: { description: string | null; website: string | null; city: string | null; state: string | null; country: string | null },
  after: { id: string; name: string; slug: string | null; publicProfileEnabled: boolean; description: string | null; website: string | null; city: string | null; state: string | null; country: string | null; updatedAt: Date }
) {
  if (!after.publicProfileEnabled || !after.slug) return;

  const meaningfulChanged =
    before.description !== after.description ||
    before.website !== after.website ||
    before.city !== after.city ||
    before.state !== after.state ||
    before.country !== after.country;
  if (!meaningfulChanged) return;

  await generateFollowerNotifications({
    organizerId: after.id,
    type: "ORGANIZER_PROFILE_UPDATED",
    title: `${after.name} updated their profile`,
    message: "Check out what's new on their public profile.",
    entityType: "Organizer",
    entityId: after.id,
    actionUrl: `/organizers/${after.slug}`,
    sourceVersion: after.updatedAt.toISOString(),
  });
}

router.post("/logo", requireProfileManageBeforeUpload, uploadRateLimit, handleUpload(uploadOrganizerLogo, "logo"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  const logoUrl = fileUrl(req, "organizer-logos", req.file.filename);
  let organizerId: string;
  let organizer: Awaited<ReturnType<typeof prisma.organizer.update>>;
  try {
    const resolved = await resolveManageableOrganizerId(req.user!);
    if ("error" in resolved) {
      await deleteStoredFile(privateStoredFileReference("organizer-logos", req.file.filename));
      return res.status(403).json({ error: resolved.error });
    }
    organizerId = resolved.organizerId;
    organizer = await prisma.organizer.update({ where: { id: organizerId }, data: { logoUrl } });
  } catch (error) {
    await deleteStoredFile(privateStoredFileReference("organizer-logos", req.file.filename)).catch((cleanupError) => {
      console.error("Failed to clean up rejected organizer logo upload:", cleanupError);
    });
    throw error;
  }
  // The organizer row now references the object. Later onboarding/audit failures
  // must not delete an asset that is already persisted in the database.
  const activationComplete = isOrganizerActivationComplete(organizer);
  if (activationComplete && !organizer.onboardingActivatedAt) await prisma.organizer.update({ where: { id: organizer.id }, data: { onboardingActivatedAt: new Date() } });
  await logAudit({ actorUserId: req.user!.id, action: "organizer.logo_updated", entityType: "Organizer", entityId: organizerId });
  res.json({ organizer });
});

router.post("/cover", requireProfileManageBeforeUpload, uploadRateLimit, handleUpload(uploadOrganizerCover, "cover"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  const coverImageUrl = fileUrl(req, "organizer-covers", req.file.filename);
  let organizerId: string;
  let organizer;
  try {
    const resolved = await resolveManageableOrganizerId(req.user!);
    if ("error" in resolved) {
      await deleteStoredFile(privateStoredFileReference("organizer-covers", req.file.filename));
      return res.status(403).json({ error: resolved.error });
    }
    organizerId = resolved.organizerId;
    organizer = await prisma.organizer.update({ where: { id: organizerId }, data: { coverImageUrl } });
  } catch (error) {
    await deleteStoredFile(privateStoredFileReference("organizer-covers", req.file.filename)).catch((cleanupError) => {
      console.error("Failed to clean up rejected organizer cover upload:", cleanupError);
    });
    throw error;
  }
  // The organizer row now references the object. Later onboarding/audit failures
  // must not delete an asset that is already persisted in the database.
  const activationComplete = isOrganizerActivationComplete(organizer);
  if (activationComplete && !organizer.onboardingActivatedAt) await prisma.organizer.update({ where: { id: organizer.id }, data: { onboardingActivatedAt: new Date() } });
  await logAudit({ actorUserId: req.user!.id, action: "organizer.cover_updated", entityType: "Organizer", entityId: organizerId });
  res.json({ organizer });
});

const ALLOWED_PLATFORMS = new Set(["instagram", "facebook", "linkedin", "twitter", "youtube", "other"]);
const MAX_SOCIAL_LINKS = 8;

const socialLinkSchema = z.object({
  platform: z.string().refine((p) => ALLOWED_PLATFORMS.has(p), "Unsupported platform"),
  url: safeUrlSchema,
});

router.post("/social-links", profileMutationRateLimit, async (req, res) => {
  const parsed = socialLinkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const resolved = await resolveManageableOrganizerId(req.user!);
  if ("error" in resolved) return res.status(403).json({ error: resolved.error });

  const count = await prisma.organizerSocialLink.count({ where: { organizerId: resolved.organizerId } });
  if (count >= MAX_SOCIAL_LINKS) {
    return res.status(400).json({ error: `You can add up to ${MAX_SOCIAL_LINKS} social links` });
  }

  const socialLink = await prisma.organizerSocialLink.create({
    data: { organizerId: resolved.organizerId, platform: parsed.data.platform, url: parsed.data.url, sortOrder: count },
  });
  await logAudit({ actorUserId: req.user!.id, action: "organizer.social_link_added", entityType: "Organizer", entityId: resolved.organizerId, metadata: { socialLinkId: socialLink.id, platform: socialLink.platform } });
  res.status(201).json({ socialLink });
});

const socialLinkPatchSchema = z.object({
  url: safeUrlSchema.optional(),
  sortOrder: z.number().int().min(0).optional(),
  active: z.boolean().optional(),
});

router.patch("/social-links/:id", profileMutationRateLimit, async (req, res) => {
  const parsed = socialLinkPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const resolved = await resolveManageableOrganizerId(req.user!);
  if ("error" in resolved) return res.status(403).json({ error: resolved.error });

  const existing = await prisma.organizerSocialLink.findFirst({ where: { id: req.params.id, organizerId: resolved.organizerId } });
  if (!existing) return res.status(404).json({ error: "Social link not found" });

  const socialLink = await prisma.organizerSocialLink.update({ where: { id: existing.id }, data: parsed.data });
  await logAudit({ actorUserId: req.user!.id, action: "organizer.social_link_updated", entityType: "Organizer", entityId: resolved.organizerId, metadata: { socialLinkId: socialLink.id } });
  res.json({ socialLink });
});

router.delete("/social-links/:id", profileMutationRateLimit, async (req, res) => {
  const resolved = await resolveManageableOrganizerId(req.user!);
  if ("error" in resolved) return res.status(403).json({ error: resolved.error });

  const existing = await prisma.organizerSocialLink.findFirst({ where: { id: req.params.id, organizerId: resolved.organizerId } });
  if (!existing) return res.status(404).json({ error: "Social link not found" });

  await prisma.organizerSocialLink.delete({ where: { id: existing.id } });
  await logAudit({ actorUserId: req.user!.id, action: "organizer.social_link_removed", entityType: "Organizer", entityId: resolved.organizerId, metadata: { socialLinkId: existing.id } });
  res.status(204).send();
});

export default router;
