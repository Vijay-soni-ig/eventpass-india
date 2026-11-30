process.env.NODE_ENV = "test";
// Static imports are hoisted above any `process.env.JWT_SECRET ??=` inside a test file,
// so the default has to be set here, before any test module loads. CI exports its own value.
process.env.JWT_SECRET ??= "test-jwt-secret";

const LEGACY_FIXTURE_PASSWORD = "testpass123";
const TEST_FIXTURE_PASSWORD = "TestPassword123!";
const LEGACY_SEED_STYLE_PASSWORD = "DevPassword123!";

const originalFetch = globalThis.fetch;

/**
 * TEST FIXTURE DEFAULT: stall reservation and payment now require an APPROVED
 * exhibitor KYC (server/src/lib/exhibitorBookingEligibility.ts). The many
 * booking-flow suites are about booking behaviour, not KYC, so a business that
 * applies to an exhibition is treated as KYC-approved by default.
 *
 * Suites that exercise the KYC gate itself opt out with the request header
 * "X-Test-Keep-Kyc-Unverified: 1", or set the status explicitly with prisma.
 * This lives only in the test harness — production code has no bypass.
 */
async function approveKycForAppliedBusiness(response: Response, headers: Headers): Promise<void> {
  if (headers.get("X-Test-Keep-Kyc-Unverified")) return;
  try {
    const body = (await response.clone().json()) as { participation?: { exhibitorBusinessId?: string } };
    const businessId = body.participation?.exhibitorBusinessId;
    if (!businessId) return;
    const { prisma } = await import("../src/lib/prisma");
    await prisma.exhibitorBusiness.update({
      where: { id: businessId },
      data: { kycWorkflowStatus: "verified", kycStatus: "verified" },
    });
  } catch {
    // Not an application response, or the business is gone — nothing to approve.
  }
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const reqMethod = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const reqPath = (() => {
    try {
      return new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url, "http://localhost").pathname;
    } catch {
      return "";
    }
  })();
  if (reqMethod === "POST" && reqPath.endsWith("/api/exhibitor/participations")) {
    const response = await originalFetch(input, init);
    if (response.ok) await approveKycForAppliedBusiness(response, new Headers(init?.headers));
    return response;
  }

  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  let pathname = rawUrl;
  try {
    pathname = new URL(rawUrl, "http://localhost").pathname;
  } catch {
    // Leave invalid URLs untouched so fetch reports the original error.
  }

  if (method === "POST" && init?.body && typeof init.body === "string") {
    try {
      const parsed = JSON.parse(init.body) as Record<string, unknown>;

      if (pathname.endsWith("/api/auth/signup")) {
        // TEST FIXTURE DEFAULT: the real signup form always sends acceptedTerms (the server
        // now requires it). Fixtures that are not about consent get it filled in; the consent
        // tests opt out with "X-Test-Keep-Terms-Unset" or pass an explicit value.
        const headers = new Headers(init.headers);
        const keepTermsUnset = headers.has("X-Test-Keep-Terms-Unset");
        const next = {
          ...parsed,
          ...(parsed.password === LEGACY_FIXTURE_PASSWORD ? { password: TEST_FIXTURE_PASSWORD } : {}),
          ...(parsed.acceptedTerms === undefined && !keepTermsUnset ? { acceptedTerms: true } : {}),
        };
        return originalFetch(input, { ...init, headers, body: JSON.stringify(next) });
      }

      if (pathname.endsWith("/api/auth/login") && parsed.password === LEGACY_FIXTURE_PASSWORD) {
        return originalFetch(input, {
          ...init,
          headers: new Headers(init.headers),
          body: JSON.stringify({ ...parsed, password: TEST_FIXTURE_PASSWORD }),
        });
      }

      if (
        pathname.endsWith("/api/auth/login") &&
        typeof parsed.email === "string" &&
        (parsed.email.startsWith("pac-") || parsed.email.startsWith("phase20c-visitor-")) &&
        parsed.password === LEGACY_SEED_STYLE_PASSWORD
      ) {
        return originalFetch(input, {
          ...init,
          headers: new Headers(init.headers),
          body: JSON.stringify({ ...parsed, password: TEST_FIXTURE_PASSWORD }),
        });
      }
    } catch {
      // Non-JSON bodies pass through unchanged.
    }
  }

  return originalFetch(input, init);
}) as typeof fetch;
