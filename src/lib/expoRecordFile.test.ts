import { expect, it } from "vitest";
import { buildExpoRecordHtml } from "./expoRecordFile";

const stall = { businessId: "b", companyName: "Mugs & <Co>", stallCodes: ["A1"], products: null, logoUrl: null, website: "javascript:alert(1)", brochureUrl: "https://files.example/b.pdf", hasPage: false, stamped: true, scanned: false, orders: [{ id: "o", number: 4, total: 598.5 }], note: "Call <b>Monday</b>", photos: ["p1", "gone"], at: "2026-12-29T10:00:00Z" };
const record = { event: { id: "e", title: "Expo", startDate: "2026-12-29", endDate: "2026-12-30", city: "Surat", venue: null }, stalls: [stall], others: [], maxPhotos: 6 };

it("puts everything in one safe page", () => {
  const html = buildExpoRecordHtml(record, new Map([["p1", "data:image/jpeg;base64,AAAA"]]));
  expect(html).toContain("Mugs &amp; &lt;Co&gt;");
  expect(html).toContain("Call &lt;b&gt;Monday&lt;/b&gt;");
  expect(html).toContain("Order 4: ₹598.50");
  expect(html).toContain('href="https://files.example/b.pdf"');
  expect(html).not.toContain("javascript:");
  expect(html.match(/<img /g)).toHaveLength(1);
});
