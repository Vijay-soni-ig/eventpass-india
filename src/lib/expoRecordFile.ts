import type { ExpoRecord } from "@/hooks/useMyExpo";
import { formatEventDays } from "@/lib/eventDates";
import { formatMoney } from "@/lib/money";
import { escapeHtml } from "@/lib/printFloorPlan";

/** The whole record as one page with the photos inside, so it opens on any computer, prints, and needs no login. */
export function buildExpoRecordHtml(record: ExpoRecord, photos: Map<string, string>): string {
  const link = (url: string | null, label: string) => (url && /^https?:\/\//.test(url) ? `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>` : "");
  const stalls = record.stalls.map((stall) => `
<section>
<h2>${escapeHtml(stall.companyName)}</h2>
<p class="small">${[stall.stallCodes.length > 0 ? `Stall ${escapeHtml(stall.stallCodes.join(", "))}` : "", stall.products ? escapeHtml(stall.products) : "", link(stall.website, "Website"), link(stall.brochureUrl, "Brochure")].filter(Boolean).join(" · ")}</p>
${stall.orders.map((order) => `<p>Order ${order.number}: ${escapeHtml(formatMoney(order.total))}</p>`).join("")}
${stall.note ? `<p class="note">${escapeHtml(stall.note)}</p>` : ""}
<div class="photos">${stall.photos.flatMap((id) => photos.get(id) ?? []).map((src) => `<img src="${escapeHtml(src)}" alt="Photo from ${escapeHtml(stall.companyName)}">`).join("")}</div>
</section>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(record.event.title)}: my expo record</title>
<style>
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; max-width: 760px; margin: 0 auto; padding: 24px; line-height: 1.5; color: black; background: white; overflow-wrap: anywhere; }
  section { border-top: 1px solid lightgray; padding: 16px 0; break-inside: avoid; }
  h2 { margin: 0; font-size: 20px; }
  .small { color: dimgray; margin: 4px 0; }
  .note { white-space: pre-wrap; }
  .photos { display: flex; flex-wrap: wrap; gap: 8px; }
  .photos img { max-width: 100%; width: 230px; border-radius: 8px; }
</style>
</head>
<body>
<h1>${escapeHtml(record.event.title)}</h1>
<p class="small">${escapeHtml([formatEventDays(record.event.startDate, record.event.endDate), record.event.venue, record.event.city].filter(Boolean).join(", "))}</p>
${stalls}
</body>
</html>`;
}
