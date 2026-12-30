import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";

const EVENT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001";
function qrPayload(ticketId: string, ticketCode: string) {
  const token = crypto.createHmac("sha256", process.env.TICKET_QR_SECRET || "ci-test-secret").update(ticketId + "." + ticketCode).digest("base64url");
  return `ETX1.${ticketCode}.${token}`;
}

const USED_QR = qrPayload("e2e-lead-ticket-used-001", "ETX-E2E-USED-001");
const ACTIVE_QR = qrPayload("e2e-lead-ticket-active-001", "ETX-E2E-ACTIVE-001");
const BIZ1_EMAIL = "biz1.staff@eventpass.test";
const BIZ2_EMAIL = "biz2.owner@eventpass.test";
const PASSWORD = "DevPassword123!";

async function login(page: Page, email: string) {
  const response = await page.request.post("/api/auth/login", { data: { email, password: PASSWORD } });
  expect(response.ok()).toBeTruthy();
  const payload = await response.json();
  expect(payload.token).toBeTruthy();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), payload.token);
  return payload.token as string;
}

async function getLeads(page: Page, token: string) {
  return page.request.get("/api/event-leads?eventId=" + EVENT_ID, {
    headers: { Authorization: "Bearer " + token },
  });
}

test.describe("Universal exhibitor lead capture", () => {
  test("captures a checked-in visitor and remains idempotent on repeat", async ({ page }) => {
    const token = await login(page, BIZ1_EMAIL);
    await page.goto("/exhibitor-dashboard/leads/capture");

    await expect(page.getByRole("heading", { name: "Scan visitors" })).toBeVisible();
    await page.getByRole("combobox", { name: "Where you're exhibiting" }).click();
    await page.getByRole("option", { name: /E2E Lead Capture Expo 2026/ }).click();

    await page.getByRole("tab", { name: "Paste code" }).click();
    await page.getByPlaceholder("Paste the text from the ticket's QR code").fill(USED_QR);
    const captureResponses: string[] = [];
    page.on("response", async (response) => {
      if (response.url().includes("/api/event-leads/") && response.request().method() === "POST") {
        let body = "";
        try { body = await response.text(); } catch { body = "<unreadable>"; }
        captureResponses.push(`${response.status()} ${response.url()} ${body}`);
      }
    });
    await page.getByRole("button", { name: "Add visitor" }).click();

    await expect(page.getByText("Visitor added", { exact: true })).toBeVisible({ timeout: 15000 }).catch(async () => {
      throw new Error(`Lead capture did not succeed. Responses: ${captureResponses.join(" | ")}`);
    });

    await page.getByPlaceholder("Paste the text from the ticket's QR code").fill(USED_QR);
    await page.getByRole("button", { name: "Add visitor" }).click();
    await expect(page.getByText("Already in your leads", { exact: true })).toBeVisible({ timeout: 15000 });

    const leads = await getLeads(page, token);
    expect(leads.ok()).toBeTruthy();
    const payload = await leads.json();
    expect(payload.leads.filter((lead: { ticketId: string }) => lead.ticketId === "e2e-lead-ticket-used-001")).toHaveLength(1);
  });

  test("rejects a valid but not checked-in ticket", async ({ page }) => {
    const token = await login(page, BIZ1_EMAIL);
    await page.goto("/exhibitor-dashboard/leads/capture");
    await page.getByRole("combobox", { name: "Where you're exhibiting" }).click();
    await page.getByRole("option", { name: /E2E Lead Capture Expo 2026/ }).click();
    await page.getByRole("tab", { name: "Paste code" }).click();
    await page.getByPlaceholder("Paste the text from the ticket's QR code").fill(ACTIVE_QR);
    await page.getByRole("button", { name: "Add visitor" }).click();

    await expect(page.getByText("Couldn't add this visitor", { exact: true }).first()).toBeVisible();
    const leads = await getLeads(page, token);
    expect(leads.ok()).toBeTruthy();
    expect((await leads.json()).leads.filter((lead: { ticketId: string }) => lead.ticketId === "e2e-lead-ticket-active-001")).toHaveLength(0);
  });

  test("does not expose capture contexts to an exhibitor without confirmed participation", async ({ page }) => {
    await login(page, BIZ2_EMAIL);
    await page.goto("/exhibitor-dashboard/leads/capture");
    await expect(page.getByText("Nowhere to scan visitors yet")).toBeVisible();
  });

  test("rejects a wrong-event QR at the authoritative resolver", async ({ page }) => {
    const token = await login(page, BIZ1_EMAIL);
    const headers = { Authorization: `Bearer ${token}` };
    const contextsResponse = await page.request.get("/api/event-leads/capture-contexts", { headers });
    expect(contextsResponse.ok()).toBeTruthy();
    const contextsPayload = await contextsResponse.json();
    const selectedContext = contextsPayload.contexts.find((context: {
      eventId: string;
      exhibitorBusinessId: string;
      exhibitionExhibitorId: string | null;
      eventExhibitorParticipationId: string | null;
    }) => context.eventId === EVENT_ID);
    expect(selectedContext, "Expected an authorized capture context for the fixture Event").toBeTruthy();

    const response = await page.request.post("/api/event-leads/capture-contexts/resolve-qr", {
      headers,
      data: {
        eventId: "e2e-wrong-event-001",
        exhibitorBusinessId: selectedContext.exhibitorBusinessId,
        exhibitionExhibitorId: selectedContext.exhibitionExhibitorId ?? undefined,
        eventExhibitorParticipationId: selectedContext.eventExhibitorParticipationId ?? undefined,
        qrPayload: USED_QR,
      },
    });
    expect(response.status()).toBe(404);
  });
});
