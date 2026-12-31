import { eventMutationRateLimit, uploadRateLimit } from "../middleware/rateLimit";
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import type { Prisma, User } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requireExhibitorBusinessAccess } from "../middleware/auth";
import path from "node:path";
import { uploadBrochure, uploadLogo, fileUrl, handleUpload } from "../middleware/upload";
import { exhibitorBusinessIdsWithPermission, hasAnyExhibitorMembership, isPlatformAdmin } from "../lib/access";
import { can, exhibitorCan } from "../lib/permissions";
import { resolveExhibitorBusinessId } from "../lib/exhibitorBusiness";
import { resolveActiveBusinessSelection } from "../lib/exhibitorBusinessSelection";
import { productsSchema } from "../lib/exhibitorProducts";
import { httpUrlOrEmpty } from "../lib/httpUrl";
import { isValidGstin, panFromGstin } from "../lib/gstin";
import { deleteStoredFile, privateStoredFileReference } from "../lib/storage";

/**
 * Resolves which business a manage-level write (PUT /, POST /logo) should
 * target: the business they can already manage, or — only if they belong
 * to no exhibitor business at all — a freshly bootstrapped one. A user who
 * has a membership but the wrong role (e.g. staff) is denied outright,
 * never silently handed a brand-new business as a side-channel.
 */
async function resolveManageableBusinessId(
  user: User,
  requestedBusinessId?: string
): Promise<{ businessId: string } | { error: string; status: 400 | 403 | 404 }> {
  const manageableIds = await exhibitorBusinessIdsWithPermission(user, "exhibitorBusiness:manage");

  if (manageableIds.length > 0) {
    const selection = resolveActiveBusinessSelection(manageableIds, requestedBusinessId);
    return "error" in selection
      ? { error: selection.error, status: selection.status }
      : selection.businessId
        ? { businessId: selection.businessId }
        : { error: "Select an active exhibitor business before saving changes", status: 400 };
  }
  if (requestedBusinessId) {
    return { error: "You do not have permission to manage this business", status: 403 };
  }
  if (await hasAnyExhibitorMembership(user.id)) {
    return { error: "You do not have permission to manage this business", status: 403 };
  }
  return { businessId: await resolveExhibitorBusinessId(user.id) };
}

/**
 * Revalidate manage permission inside the same transaction as the profile
 * write. Membership mutations lock the business row too, so a concurrent
 * revoke/demotion cannot slip between authorization and persistence.
 */
async function updateBusinessForManager(
  user: User,
  businessId: string,
  data: Prisma.ExhibitorBusinessUpdateInput
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${businessId} FOR UPDATE`;

    if (!isPlatformAdmin(user)) {
      const membership = await tx.exhibitorMembership.findFirst({
        where: {
          exhibitorBusinessId: businessId,
          userId: user.id,
          status: "active",
          business: { suspended: false },
        },
        select: { role: true, customPermissions: true },
      });
      if (!membership || !exhibitorCan(membership, "exhibitorBusiness:manage")) {
        throw new Error("Business management permission changed; refresh and try again");
      }
    }

    // "Verified" is about one account. Another holder, number or IFSC has not been checked by anyone.
    const bank = ["bankAccountName", "bankAccountNumber", "bankIfsc"] as const;
    if (bank.some((field) => data[field] !== undefined)) {
      const before = await tx.exhibitorBusiness.findUniqueOrThrow({ where: { id: businessId }, select: { bankAccountName: true, bankAccountNumber: true, bankIfsc: true } });
      if (bank.some((field) => data[field] !== undefined && (data[field] || null) !== (before[field] || null))) data = { ...data, bankVerified: false };
    }

    return tx.exhibitorBusiness.update({ where: { id: businessId }, data });
  });
}

async function requireBusinessManageBeforeUpload(req: Request, res: Response, next: NextFunction) {
  try {
    const resolved = await resolveManageableBusinessId(req.user!, req.get("X-Exhibitor-Business-Id")?.trim());
    if ("error" in resolved) return res.status(resolved.status).json({ error: resolved.error });
    return next();
  } catch (error) {
    return next(error);
  }
}

const router = Router();

router.use(requireAuth, requireExhibitorBusinessAccess);

// Bank account and tax identifiers are only returned to users who can also
// manage the business profile (owner/admin) — a lower-privilege "staff"
// member holding only exhibitorBusiness:view (e.g. booth scanning staff)
// has no operational need for the company's bank account number/IFSC/GST/PAN.
const BANK_AND_TAX_FIELDS = [
  "bankAccountName",
  "bankAccountNumber",
  "bankIfsc",
  "gst",
  "pan",
  "registrationNumber",
  "taxCategory",
  "invoicePreference",
  "bankVerified",
  "kycStatus",
] as const;

router.get("/", async (req, res) => {
  const viewIds = await exhibitorBusinessIdsWithPermission(req.user!, "exhibitorBusiness:view");
  const requestedBusinessId = req.get("X-Exhibitor-Business-Id")?.trim();

  const selection = resolveActiveBusinessSelection(viewIds, requestedBusinessId);
  if ("error" in selection) return res.status(selection.status).json({ error: selection.error });

  const selectedBusinessId = selection.businessId;
  const business = selectedBusinessId
    ? await prisma.$transaction(async (tx) => {
        // Serialize the profile read against membership revocation, role
        // changes, and business suspension using the same parent-row lock
        // acquired by exhibitor membership mutation routes.
        if (!isPlatformAdmin(req.user!)) {
          await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${selectedBusinessId} FOR UPDATE`;
          const membership = await tx.exhibitorMembership.findFirst({
            where: {
              exhibitorBusinessId: selectedBusinessId,
              userId: req.user!.id,
              status: "active",
              business: { suspended: false },
            },
            select: { role: true, customPermissions: true },
          });
          if (!membership || !exhibitorCan(membership, "exhibitorBusiness:view")) {
            return null;
          }

          const currentBusiness = await tx.exhibitorBusiness.findUnique({ where: { id: selectedBusinessId } });
          if (!currentBusiness) return null;

          if (!exhibitorCan(membership, "exhibitorBusiness:manage")) {
            for (const field of BANK_AND_TAX_FIELDS) {
              (currentBusiness as Record<string, unknown>)[field] = null;
            }
          }
          return currentBusiness;
        }

        return tx.exhibitorBusiness.findUnique({ where: { id: selectedBusinessId } });
      })
    : null;

  res.json({ business });
});

const optionalTrimmedText = (max: number) => z.string().trim().max(max).optional();
const optionalIndiaIdentifier = (max: number, pattern: RegExp, label: string) =>
  z.string().trim().max(max).refine((value) => value === "" || pattern.test(value), {
    message: `Invalid ${label} format`,
  }).optional();

const upsertSchema = z.object({
  // Optional in a partial update, but never cleared: organizers see this name on applications.
  companyName: z.string().trim().min(2, "Business name must be at least 2 characters").max(160).optional(),
  businessType: optionalTrimmedText(80),
  address: optionalTrimmedText(1000),
  // GSTIN is optional. When given it must be well-formed AND carry a correct check character.
  gst: z.string().trim().max(15).refine((value) => value === "" || isValidGstin(value), {
    message: "Invalid GSTIN — please check the number and try again",
  }).optional(),
  pan: optionalIndiaIdentifier(10, /^[A-Z]{5}[0-9]{4}[A-Z]$/i, "PAN"),
  // CIN (21 chars), LLPIN (AAA-1234) or a state Shop Act number — formats vary, so validate shape only.
  registrationNumber: optionalIndiaIdentifier(30, /^[A-Z0-9][A-Z0-9/ -]{3,29}$/i, "registration number"),
  website: httpUrlOrEmpty(500).optional(),
  brandPrimaryColor: optionalTrimmedText(20),
  brandSecondaryColor: optionalTrimmedText(20),
  bankAccountName: optionalTrimmedText(100),
  bankAccountNumber: optionalIndiaIdentifier(18, /^[0-9]{6,18}$/, "bank account number"),
  bankIfsc: optionalIndiaIdentifier(11, /^[A-Z]{4}0[A-Z0-9]{6}$/i, "IFSC"),
  taxCategory: optionalTrimmedText(40),
  invoicePreference: optionalTrimmedText(40),
  // Public directory: opt-in, with a short line and a city. Shown only once KYC is verified.
  directoryListed: z.boolean().optional(),
  directoryTagline: z.string().trim().max(160).optional(),
  directoryCity: z.string().trim().max(120).optional(),
  // What the business exhibits, comma separated; shown to visitors on hall maps and in exhibitor lists.
  products: productsSchema.optional(),
});

router.put("/", eventMutationRateLimit, async (req, res) => {
  const parsed = upsertSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }

  // A GSTIN embeds the holder's PAN; if both are supplied they must agree.
  const { gst: submittedGst, pan: submittedPan } = parsed.data;
  if (submittedGst && submittedPan && panFromGstin(submittedGst) !== submittedPan.trim().toUpperCase()) {
    return res.status(400).json({ error: "The PAN inside your GSTIN does not match the PAN you entered" });
  }

  const resolved = await resolveManageableBusinessId(req.user!, req.get("X-Exhibitor-Business-Id")?.trim());
  if ("error" in resolved) return res.status(resolved.status).json({ error: resolved.error });
  try {
    const business = await updateBusinessForManager(req.user!, resolved.businessId, parsed.data);
    res.json({ business });
  } catch (error) {
    if (error instanceof Error && error.message === "Business management permission changed; refresh and try again") {
      return res.status(403).json({ error: error.message });
    }
    throw error;
  }
});

/** Stores an uploaded company file and points the business to it. The file goes again when the change is refused. */
function companyFileRoute(folder: "business-logos" | "exhibitor-brochures", field: "logoUrl" | "brochureUrl") {
  return async (req: Request, res: Response) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const discard = (filename: string) => deleteStoredFile(privateStoredFileReference(folder, filename)).catch((error) => console.error(`A file in ${folder} could not be deleted:`, error));
    const uploaded = req.file.filename;
    let before: string | null;
    let business: Awaited<ReturnType<typeof updateBusinessForManager>>;
    try {
      const resolved = await resolveManageableBusinessId(req.user!, req.get("X-Exhibitor-Business-Id")?.trim());
      if ("error" in resolved) {
        await discard(uploaded);
        return res.status(resolved.status).json({ error: resolved.error });
      }
      before = (await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: resolved.businessId }, select: { logoUrl: true, brochureUrl: true } }))[field];
      business = await updateBusinessForManager(req.user!, resolved.businessId, { [field]: fileUrl(req, folder, uploaded) });
    } catch (error) {
      await discard(uploaded);
      if (error instanceof Error && error.message === "Business management permission changed; refresh and try again") return res.status(403).json({ error: error.message });
      throw error;
    }
    if (field === "brochureUrl" && before) await discard(path.posix.basename(before));
    return res.json({ business });
  };
}

router.post("/logo", requireBusinessManageBeforeUpload, uploadRateLimit, handleUpload(uploadLogo, "logo"), companyFileRoute("business-logos", "logoUrl"));
router.post("/brochure", requireBusinessManageBeforeUpload, uploadRateLimit, handleUpload(uploadBrochure, "brochure"), companyFileRoute("exhibitor-brochures", "brochureUrl"));

router.delete("/brochure", uploadRateLimit, async (req, res) => {
  const resolved = await resolveManageableBusinessId(req.user!, req.get("X-Exhibitor-Business-Id")?.trim());
  if ("error" in resolved) return res.status(resolved.status).json({ error: resolved.error });
  const { brochureUrl } = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: resolved.businessId }, select: { brochureUrl: true } });
  const business = await updateBusinessForManager(req.user!, resolved.businessId, { brochureUrl: null });
  if (brochureUrl) await deleteStoredFile(privateStoredFileReference("exhibitor-brochures", path.posix.basename(brochureUrl))).catch((error) => console.error("A brochure could not be deleted:", error));
  return res.json({ business });
});

export default router;
