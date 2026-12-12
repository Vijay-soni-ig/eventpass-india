import type { APIRequestContext, Page } from "@playwright/test";

export const E2E_PASSWORD = "DevPassword123!";

/** Creates a fresh visitor account through the API. */
export async function createVisitor(request: APIRequestContext, label = "visitor") {
  const email = `e2e-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const signup = await request.post("/api/auth/signup", {
    data: { acceptedTerms: true, email, password: E2E_PASSWORD, fullName: `E2E ${label}`, userType: "visitor" },
  });
  if (!signup.ok()) throw new Error(`visitor signup failed: ${signup.status()} ${await signup.text()}`);
  const { token } = (await signup.json()) as { token: string };
  return { email, password: E2E_PASSWORD, token };
}

/**
 * Booking tickets or registering needs an account (guests get a login popup), so a spec that is
 * about the booking itself starts signed in: create a visitor and hand the browser their session.
 */
export async function signInAsVisitor(page: Page, label = "visitor") {
  const visitor = await createVisitor(page.request, label);
  await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), visitor.token);
  return visitor;
}
