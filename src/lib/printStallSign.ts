import { escapeHtml } from "@/lib/printFloorPlan";

interface StallSign { eventTitle: string; companyName: string; qrImage: string }

/** The A4 sign an exhibitor hangs at the stall: one QR code and what it is for. Built as a page of its own for the Print dialog. */
function buildStallSignHtml({ eventTitle, companyName, qrImage }: StallSign, what: string, more: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(companyName)} sign</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: black; text-align: center; }
  p, h1 { margin: 0; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
  .event { font-size: 24px; padding-top: 12mm; }
  h1 { font-size: 52px; line-height: 1.1; margin: 8mm 0; }
  .what { font-size: 38px; font-weight: 700; }
  img { display: block; width: 125mm; height: 125mm; margin: 8mm auto; }
  .how { font-size: 24px; }
  .small { font-size: 18px; color: dimgray; margin-top: 4mm; }
</style>
</head>
<body>
<p class="event">${escapeHtml(eventTitle)}</p>
<h1>${escapeHtml(companyName)}</h1>
<p class="what">${escapeHtml(what)}</p>
<img src="${escapeHtml(qrImage)}" alt="QR code">
<p class="how">Point your phone camera at the code</p>
<p class="small">${escapeHtml(more)}</p>
</body>
</html>`;
}

export const buildExpoPassSignHtml = (sign: StallSign) => buildStallSignHtml(sign, "Scan for your Expo Pass stamp", "Collect stamps at the stalls and unlock offers");
export const buildStallShopSignHtml = (sign: StallSign) => buildStallSignHtml(sign, "Order here and pay with UPI", "Choose, pay in your UPI app and collect at this stall");
