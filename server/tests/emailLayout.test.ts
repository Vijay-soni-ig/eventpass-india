import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { actionLabel, eventDays, eventForEmail, renderEmailHtml, renderEmailText, type EmailContent } from "../src/lib/emailLayout";

const base: EmailContent = {
  title: "Your ticket for Tech Expo is confirmed",
  body: "Your ticket is attached.\n\nShow the QR code at the gate.",
  action: { label: "Open my ticket", url: "https://example.com/my-tickets/event/t1?a=1&b=2" },
  event: { title: "Tech Expo", when: "Fri, 15 Jan 2027", where: "Riverfront, Ahmedabad" },
  supportEmail: "support@exhibittix.com",
};

test("an email has the heading, each paragraph, the event, one button and where to get help", () => {
  const html = renderEmailHtml(base);
  assert.match(html, /<h1[^>]*>Your ticket for Tech Expo is confirmed<\/h1>/);
  assert.match(html, /<p[^>]*>Your ticket is attached\.<\/p><p[^>]*>Show the QR code at the gate\.<\/p>/);
  assert.match(html, /Fri, 15 Jan 2027/);
  assert.match(html, /<a href="https:\/\/example\.com\/my-tickets\/event\/t1\?a=1&amp;b=2"[^>]*>Open my ticket<\/a>/);
  assert.match(html, /mailto:support@exhibittix\.com/);
  assert.doesNotMatch(html, /Stop these emails/);
});

test("words from people are never read as HTML", () => {
  const evil = `<img src=x onerror=alert(1)> "&'`;
  const html = renderEmailHtml({ ...base, title: evil, body: evil, code: evil, event: { title: evil, when: evil, where: evil }, action: { label: evil, url: `https://e.com/"><script>` }, reason: evil, supportEmail: `a"><b>@e.com` });
  assert.doesNotMatch(html, /<img src=x|<script|"><b>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &quot;&amp;&#39;/);
});

test("an optional email can be stopped, in both versions", () => {
  const content = { ...base, unsubscribeUrl: "https://example.com/unsubscribe?t=1" };
  assert.match(renderEmailHtml(content), /href="https:\/\/example\.com\/unsubscribe\?t=1"[^>]*>Stop these emails/);
  assert.match(renderEmailText(content), /Unsubscribe: https:\/\/example\.com\/unsubscribe\?t=1/);
});

test("the plain version carries the same message and link", () => {
  const text = renderEmailText(base);
  assert.match(text, /Show the QR code at the gate\.\n\nTech Expo\nWhen: Fri, 15 Jan 2027\nWhere: Riverfront, Ahmedabad\n\nOpen my ticket: https:\/\/example\.com\/my-tickets\/event\/t1\?a=1&b=2/);
});

test("the button says where it leads", () => {
  assert.equal(actionLabel("/organizer/payments", "REFUND_REQUESTED"), "Review the request");
  assert.equal(actionLabel("/organizer/payments"), "Open payments");
  assert.equal(actionLabel("/my-tickets/event/t1", "EVENT_TICKETS_CONFIRMED"), "Open my ticket");
  assert.equal(actionLabel("/exhibitor-dashboard/support"), "Open my request");
  assert.equal(actionLabel(`${process.env.APP_BASE_URL ?? "http://localhost:5173"}/reset-password?token=x`), "Set a new password");
  assert.equal(actionLabel("/"), "Open ExhibitTix");
});

test("event days read as words", () => {
  const day = (value: string) => new Date(`${value}T00:00:00Z`);
  assert.equal(eventDays(null, null), null);
  assert.equal(eventDays(day("2027-01-15"), day("2027-01-15")), "Fri, 15 Jan, 2027");
  assert.equal(eventDays(day("2027-01-15"), day("2027-01-16")), "Fri, 15 Jan, 2027 to Sat, 16 Jan, 2027");
});

test("a notice names the event it is about, however it refers to it", async () => {
  const event = await prisma.event.findFirst({ where: { exhibition: { isNot: null } }, select: { id: true, title: true, exhibition: { select: { id: true } } } });
  if (event) {
    assert.equal((await eventForEmail({ eventId: event.id }, null, null))?.title, event.title);
    assert.equal((await eventForEmail({}, "Event", event.id))?.title, event.title);
    assert.equal((await eventForEmail({ exhibitionId: event.exhibition!.id }, "ExhibitionExhibitor", "x"))?.title, event.title);
  }
  assert.equal(await eventForEmail({}, "SupportTicket", "00000000-0000-4000-8000-000000000000"), null);
  assert.equal(await eventForEmail({}, "RefundRequest", "00000000-0000-4000-8000-000000000000"), null);
  await prisma.$disconnect();
});
