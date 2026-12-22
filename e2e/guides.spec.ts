import { test, expect } from "@playwright/test";

test.describe("organizer guides", () => {
  test("the guides list shows the published guides, is open to search engines and is linked from the footer", async ({ page }) => {
    await page.goto("/guides");
    await expect(page.getByRole("heading", { name: "Guides for event organizers", level: 1 })).toBeVisible();
    await expect(page.locator("main").getByRole("link", { name: /How to run a trade show in India/ })).toBeVisible();
    await expect(page.locator("main").getByRole("link", { name: /How to price and sell exhibition stalls/ })).toBeVisible();
    await expect(page.locator("main").getByRole("link", { name: /How to sell event tickets online/ })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /^index/);
    await expect(page.getByRole("contentinfo").getByRole("link", { name: "Organizer guides" })).toBeVisible();
  });

  test("a published guide opens from the list with no draft notice", async ({ page }) => {
    await page.goto("/guides");
    await page.locator("main").getByRole("link", { name: /How to run a trade show in India/ }).click();
    await expect(page).toHaveURL(/\/guides\/how-to-run-a-trade-show-in-india$/);
    await expect(page.getByRole("heading", { name: /How to run a trade show in India/, level: 1 })).toBeVisible();
    await expect(page.getByText("Draft for review")).toHaveCount(0);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /^index/);
    await expect(page.getByRole("link", { name: "Create your event" })).toBeVisible();
  });

  test("an unknown guide shows the not found page", async ({ page }) => {
    await page.goto("/guides/does-not-exist");
    await expect(page.getByRole("heading", { name: "404", exact: true })).toBeVisible();
  });
});

test.describe("help centre articles", () => {
  test("the help page lists step-by-step articles and one opens", async ({ page }) => {
    await page.goto("/help");
    await expect(page.getByRole("heading", { name: "Step-by-step help", level: 2 })).toBeVisible();
    await page.getByRole("link", { name: /Create and publish your first event/ }).click();
    await expect(page).toHaveURL(/\/help\/create-and-publish-an-event$/);
    await expect(page.getByRole("heading", { name: "Create and publish your first event", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Contact support" })).toBeVisible();
  });

  test("help search finds articles as well as FAQs", async ({ page }) => {
    await page.goto("/help");
    await page.getByLabel("Search help articles").fill("duplicate");
    await expect(page.getByRole("link", { name: /Reuse an event you ran before/ })).toBeVisible();
  });
});

test.describe("newsletter sign-up", () => {
  test("the form needs the consent box and then confirms", async ({ page }) => {
    await page.goto("/guides");
    const email = `e2e-news-${Date.now()}@example.com`;
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Subscribe" }).click();
    await expect(page.getByRole("alert")).toContainText("tick the box");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Subscribe" }).click();
    await expect(page.getByText("You're on the list")).toBeVisible();
  });

  test("the unsubscribe page explains a missing link", async ({ page }) => {
    await page.goto("/newsletter/unsubscribe");
    await expect(page.getByText("Link not valid")).toBeVisible();
  });
});

test.describe("changelog", () => {
  test("lists dated changes, newest first", async ({ page }) => {
    await page.goto("/changelog");
    await expect(page.getByRole("heading", { name: "What's new on ExhibitTix", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Guides and step-by-step help", level: 2 })).toBeVisible();
    await expect(page.locator("main time").first()).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}$/);
  });
});

test.describe("invite organizers page", () => {
  test("shows a valid referral code and explains the steps", async ({ page }) => {
    await page.goto("/invite?code=abcd2345");
    await expect(page.getByRole("heading", { name: "You're invited to ExhibitTix", level: 1 })).toBeVisible();
    await expect(page.getByTestId("invite-code")).toHaveText("ABCD2345");
    await expect(page.getByRole("link", { name: "Create your organizer account" })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });

  test("ignores a code that is not letters and digits", async ({ page }) => {
    await page.goto("/invite?code=%3Cscript%3E");
    await expect(page.getByTestId("invite-code")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible();
  });
});

test.describe("integrations", () => {
  test("the integrations page says what exists and takes a request", async ({ page }) => {
    await page.goto("/integrations");
    await expect(page.getByRole("heading", { name: "Integrations and API", level: 1 })).toBeVisible();
    await expect(page.getByText("does not have a public API")).toBeVisible();
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByRole("alert")).toContainText("Please add your name");
    await page.getByLabel("Your name").fill("E2E Organizer");
    await page.getByLabel("Email", { exact: true }).fill(`e2e-integration-${Date.now()}@example.com`);
    await page.getByLabel("What do you want to connect, and why?").fill("Send my attendee list to Tally every night.");
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText("Thanks, we've got your request")).toBeVisible();
  });
});

test.describe("exhibitor directory", () => {
  test("the directory opens, searches and says when nothing is listed", async ({ page }) => {
    await page.goto("/exhibitor-directory");
    await expect(page.getByRole("heading", { name: "Exhibitor directory", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Search exhibitors")).toBeVisible();
    await page.getByLabel("Search exhibitors").fill("zzzz-no-such-exhibitor");
    await expect(page.getByRole("heading", { name: "No exhibitors match" })).toBeVisible();
  });

  test("an unknown exhibitor shows not found and stays out of search engines", async ({ page }) => {
    await page.goto("/exhibitor-directory/00000000-0000-4000-8000-000000000000");
    await expect(page.getByRole("heading", { name: "Exhibitor not found" })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });
});
