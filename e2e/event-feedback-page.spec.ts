import { test, expect } from "@playwright/test";

// The "How was it?" page behind the after-event email: rate, comment, send, change the answer.
const TOKEN = "eyJlIjoiZXZlbnQtMSIsInUiOiJ1c2VyLTEifQ.signature-for-test";

test("an attendee rates the event from the email link and can change their answer", async ({ page }) => {
  const posted: Array<{ rating: number; comment: string | null }> = [];
  await page.route("**/api/public/event-feedback**", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { token: string; rating: number; comment: string | null };
      expect(body.token).toBe(TOKEN);
      posted.push({ rating: body.rating, comment: body.comment });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ answer: { rating: body.rating, comment: body.comment, updatedAt: new Date().toISOString() } }) });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ event: { id: "event-1", title: "Pune Design Meetup", startDate: "2027-03-10T00:00:00.000Z", endDate: null, organizerName: "Pune Makers" }, open: true, answer: null }),
    });
  });

  await page.goto(`/feedback/${TOKEN}`);
  await expect(page.getByRole("heading", { name: "How was Pune Design Meetup?" })).toBeVisible();

  // Sending without a rating asks for one.
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByRole("alert")).toHaveText("Choose from 1 to 5 stars.");
  expect(posted).toHaveLength(0);

  await page.getByRole("radio", { name: "4 stars: Very good" }).click();
  await expect(page.getByRole("radio", { name: "4 stars: Very good" })).toHaveAttribute("aria-checked", "true");
  await page.getByLabel("Anything to add? (optional)").fill("Great talks, the queue at the door was long.");
  await page.getByRole("button", { name: "Send feedback" }).click();

  await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();
  await expect(page.getByText("Your answer went to Pune Makers.")).toBeVisible();
  expect(posted).toEqual([{ rating: 4, comment: "Great talks, the queue at the door was long." }]);

  await page.getByRole("button", { name: "Change my answer" }).click();
  // The form reopens with the answer just sent.
  await expect(page.getByRole("radio", { name: "4 stars: Very good" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("radio", { name: "5 stars: Excellent" }).click();
  await page.getByRole("button", { name: "Update my answer" }).click();
  await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();
  expect(posted[1].rating).toBe(5);
});

test("a link that doesn't work, and an event that stopped collecting, say so plainly", async ({ page }) => {
  await page.route("**/api/public/event-feedback**", (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "This feedback link is not valid." }) }));
  await page.goto("/feedback/not-a-real-token-at-all");
  await expect(page.getByRole("heading", { name: "Link not valid" })).toBeVisible();

  await page.unroute("**/api/public/event-feedback**");
  await page.route("**/api/public/event-feedback**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ event: { id: "event-1", title: "Pune Design Meetup", startDate: null, endDate: null, organizerName: null }, open: false, answer: null }),
  }));
  await page.goto(`/feedback/${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Feedback is closed" })).toBeVisible();
});
