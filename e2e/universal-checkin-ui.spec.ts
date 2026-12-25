import { createHmac } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";

const PASSWORD = "DevPassword123!";
const EVENT_TITLE = "E2E Lead Capture Expo 2026";

async function loginAsOrganizer(page: Page) {
  const response = await page.request.post("/api/auth/login", {
    data: { email: "org1.owner@eventpass.test", password: PASSWORD },
  });
  expect(response.ok(), `organizer login failed: ${await response.text()}`).toBeTruthy();
  const payload = await response.json();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), payload.token);
}

function qrPayload(ticketId: string, ticketCode: string) {
  const secret = process.env.TICKET_QR_SECRET || process.env.JWT_SECRET || "ci-test-secret";
  const signature = createHmac("sha256", secret).update(ticketId + "." + ticketCode).digest("base64url");
  return `ETX1.${ticketCode}.${signature}`;
}

test.describe("Universal event check-in scanner UI", () => {
  test("rejects invalid codes, keeps tickets to their event, explains duplicates, and finds tickets by hand", async ({ page }) => {
    await loginAsOrganizer(page);
    await page.goto("/organizer/checkin");

    await expect(page.getByRole("heading", { name: "Check-in", exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: "Event" }).click();
    await page.getByRole("option", { name: EVENT_TITLE }).click();
    await page.getByRole("tab", { name: "Find a ticket" }).click();
    const lookupInput = page.getByRole("textbox", { name: "Ticket code, name or email" });
    const submit = page.getByRole("button", { name: "Check in this code" });

    // A whole scanned code that the server does not recognise is rejected.
    await lookupInput.fill("ETX1.NOT-A-TICKET.bad-signature");
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByRole("heading", { name: "Check-in Rejected" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Check-in Rejected" }).locator("xpath=..").getByText("Invalid or unrecognized ticket QR code", { exact: true })).toBeVisible();

    // The signed fixture belongs to EVENT_TITLE. Selecting a different event must
    // surface the server's event-mismatch rejection before any ticket state is changed.
    await page.getByRole("combobox", { name: "Event" }).click();
    await page.getByRole("option", { name: "E2E Linked Exhibition Event 2026" }).click();
    await page.getByRole("tab", { name: "Find a ticket" }).click();
    await lookupInput.fill(qrPayload("e2e-lead-ticket-used-001", "ETX-E2E-USED-001"));
    const mismatchResponsePromise = page.waitForResponse((response) =>
      response.url().includes("/api/event-ticket-check-ins") &&
      response.request().method() === "POST",
    );
    await submit.click();
    const mismatchResponse = await mismatchResponsePromise;
    expect(mismatchResponse.status()).toBe(409);
    expect(await mismatchResponse.json()).toMatchObject({
      error: "This ticket belongs to a different event",
    });
    await expect(page.getByRole("heading", { name: "Check-in Rejected" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Check-in Rejected" }).locator("xpath=..").getByText("This ticket belongs to a different event", { exact: true })).toBeVisible();

    // Restore the owning event. This deterministic fixture is already USED.
    // Scanning it must never grant entry again.
    await page.getByRole("combobox", { name: "Event" }).click();
    await page.getByRole("option", { name: EVENT_TITLE }).click();
    await page.getByRole("tab", { name: "Find a ticket" }).click();
    await lookupInput.fill(qrPayload("e2e-lead-ticket-used-001", "ETX-E2E-USED-001"));
    await submit.click();
    await expect(page.getByRole("heading", { name: "Already Checked In" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Already Checked In" }).locator("xpath=..").getByText(/already (been )?checked in/)).toBeVisible();
    const duplicateResultCard = page.getByRole("heading", { name: "Already Checked In" }).locator("xpath=../..");
    await expect(duplicateResultCard.getByText("ETX-E2E-USED-001", { exact: true })).toHaveCount(0);

    // Someone without their QR code is found by ticket code; a used ticket offers no check-in.
    await lookupInput.fill("ETX-E2E-USED");
    const matches = page.getByRole("list", { name: "Matching tickets" });
    await expect(matches.getByText("ETX-E2E-USED-001")).toBeVisible();
    await expect(matches.getByText("Checked in", { exact: true })).toBeVisible();
    await expect(matches.getByRole("button", { name: /^Check in / })).toHaveCount(0);

    // The event stays chosen on this device.
    await page.reload();
    await expect(page.getByRole("combobox", { name: "Event" })).toContainText(EVENT_TITLE);
  });

  test("prints name badges in bulk and remembers the print-at-check-in switch on this device", async ({ page }) => {
    await loginAsOrganizer(page);
    await page.goto("/organizer/checkin");
    await page.getByRole("combobox", { name: "Event" }).click();
    await page.getByRole("option", { name: EVENT_TITLE }).click();

    await expect(page.getByRole("heading", { name: "Name badges" })).toBeVisible();
    await page.getByRole("combobox", { name: "Print badges for" }).click();
    await page.getByRole("option", { name: "Already checked in" }).click();
    const badgeResponsePromise = page.waitForResponse((response) => response.url().includes("/api/event-ticket-check-ins/badges.pdf"));
    await page.getByRole("button", { name: "Download PDF" }).click();
    const badgeResponse = await badgeResponsePromise;
    expect(badgeResponse.status()).toBe(200);
    expect(badgeResponse.url()).toContain("checkedIn=yes");
    expect(badgeResponse.url()).toContain("layout=sheet");
    expect(badgeResponse.headers()["content-type"]).toContain("application/pdf");
    expect(Number(badgeResponse.headers()["x-badge-count"])).toBeGreaterThan(0);

    const autoPrint = page.getByRole("switch", { name: "Print a badge at each check-in" });
    await expect(autoPrint).not.toBeChecked();
    await autoPrint.click();
    await expect(autoPrint).toBeChecked();
    await page.reload();
    await expect(page.getByRole("switch", { name: "Print a badge at each check-in" })).toBeChecked();
  });
});
