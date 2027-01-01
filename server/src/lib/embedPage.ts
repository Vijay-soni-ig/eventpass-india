import type { PublishedFloorPlanResult } from "./floorPlanQueries";
import type { StallTypeSummary } from "./stallSummary";
import type { EmbedView } from "./websiteEmbed";

/** The page an organizer shows on their own website: plain HTML that works without JavaScript. Everything paid opens on ExhibitTix. */

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
const e = escapeHtml;

export interface EmbedTicket {
  id: string;
  name: string;
  description?: string | null;
  price: unknown;
  currency: string;
  remaining: number;
  soldOut: boolean;
  lowStock?: boolean;
  seated?: boolean;
}

export interface EmbedPageData {
  siteUrl: string;
  event: { id: string; title: string; when: string | null; place: string | null };
  show: EmbedView;
  /** null: this event sells no tickets here. */
  tickets: { list: EmbedTicket[]; paidOnSale: boolean; opens: string | null } | null;
  /** null: this event has no stalls. */
  stalls: { types: StallTypeSummary[]; plans: PublishedFloorPlanResult[] } | null;
  ended: boolean;
}

export function money(value: unknown, currency = "INR"): string {
  const amount = Number(value);
  if (amount === 0) return "Free";
  const digits = Number.isInteger(amount) ? 0 : 2;
  return `${currency === "INR" ? "₹" : `${currency} `}${amount.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: 2 })}`;
}

const stallName = (code: string | null, id: string) => code?.trim() || id.slice(0, 6);
const typeName = (type: StallTypeSummary) => {
  const kind = type.stallType ? type.stallType.charAt(0).toUpperCase() + type.stallType.slice(1).replace(/_/g, " ") : "Stall";
  return type.size ? `${kind}, ${type.size}` : kind;
};

function ticketsHtml(data: EmbedPageData, link: (path: string) => string): string {
  if (!data.tickets) return "";
  const { list, paidOnSale, opens } = data.tickets;
  if (list.length === 0) return `<section><h2>Tickets</h2><p class="note">${opens ? `Tickets go on sale on ${e(opens)}.` : "No tickets are on sale right now."}</p></section>`;
  const rows = list.map((ticket) => {
    const canBuy = !ticket.soldOut && (paidOnSale || Number(ticket.price) === 0);
    const label = ticket.seated ? "Choose seats" : Number(ticket.price) === 0 ? "Get ticket" : "Buy ticket";
    const action = canBuy
      ? `<a class="btn" target="_blank" rel="noopener" href="${e(link(`/event/${data.event.id}/tickets${ticket.seated ? "" : `?ticket=${encodeURIComponent(ticket.id)}`}`))}" aria-label="${e(`${label}: ${ticket.name} (opens ExhibitTix)`)}">${label}</a>`
      : `<span class="off">${ticket.soldOut ? "Sold out" : "Not on sale yet"}</span>`;
    return `<li><div class="what"><strong>${e(ticket.name)}</strong>${ticket.description ? `<span class="desc">${e(ticket.description)}</span>` : ""}${canBuy && ticket.lowStock ? `<span class="few">Filling fast</span>` : ""}</div><span class="price">${e(money(ticket.price, ticket.currency))}</span>${action}</li>`;
  });
  return `<section><h2>Tickets</h2><ul class="rows">${rows.join("")}</ul></section>`;
}

/** One hall as a drawing. Free stalls are links; the rest are only shown. */
function hallHtml(plan: PublishedFloorPlanResult, data: EmbedPageData, link: (path: string) => string): string {
  const turn = (item: { x: number; y: number; width: number; height: number; rotation: number }) =>
    item.rotation ? ` transform="rotate(${item.rotation} ${item.x + item.width / 2} ${item.y + item.height / 2})"` : "";
  const text = (item: { x: number; y: number; width: number; height: number }, label: string, cls: string) => {
    // Letters are about 0.6 of their height wide, so this is the largest size that still fits.
    const size = Math.min(28, item.height * 0.5, (item.width * 0.9) / Math.max(1, label.length * 0.6));
    return `<text class="${cls}" x="${item.x + item.width / 2}" y="${item.y + item.height / 2}" font-size="${size.toFixed(2)}" text-anchor="middle" dominant-baseline="central">${e(label)}</text>`;
  };
  const elements = plan.elements.map((item) =>
    `<g${turn(item)}><rect class="el" x="${item.x}" y="${item.y}" width="${item.width}" height="${item.height}" rx="2"/>${item.label ? text(item, item.label, "ellabel") : ""}</g>`);
  const objects = plan.objects.filter((item) => item.stall).map((item) => {
    const stall = item.stall!;
    const name = stallName(stall.code, stall.id);
    const status = stall.status === "available" ? "free" : stall.status === "sold" ? "sold" : "held";
    const words = status === "free" ? `Stall ${name}, ${[stall.size, money(stall.price)].filter(Boolean).join(", ")}. Free. Opens ExhibitTix`
      : `Stall ${name}, ${status === "sold" ? "booked" : "on hold"}${stall.exhibitor ? `, ${stall.exhibitor.name}` : ""}`;
    const shape = `<title>${e(words)}</title><rect class="stall ${status}" x="${item.x}" y="${item.y}" width="${item.width}" height="${item.height}" rx="2"/>${item.labelVisible ? text(item, name, "label") : ""}`;
    return status === "free" && !data.ended
      ? `<a href="${e(link(`/event/${data.event.id}/exhibit?stall=${encodeURIComponent(stall.id)}`))}" target="_blank" rel="noopener" aria-label="${e(words)}"><g${turn(item)}>${shape}</g></a>`
      : `<g${turn(item)}>${shape}</g>`;
  });
  return `<figure><figcaption>${e(plan.hall.name)}</figcaption><div class="map"><svg viewBox="0 0 ${plan.canvasWidth} ${plan.canvasHeight}" role="group" aria-label="${e(`Stall map of ${plan.hall.name}`)}">${elements.join("")}${objects.join("")}</svg></div></figure>`;
}

function stallsHtml(data: EmbedPageData, link: (path: string) => string): string {
  if (!data.stalls) return "";
  const { types, plans } = data.stalls;
  if (types.length === 0) return `<section><h2>Stalls</h2><p class="note">Stalls are not listed yet.</p></section>`;
  const free = types.reduce((sum, type) => sum + type.available, 0);
  const rows = types.map((type) =>
    `<li><div class="what"><strong>${e(typeName(type))}</strong><span class="desc">${type.available > 0 ? `${type.available} of ${type.total} free` : "Fully booked"}</span></div><span class="price">${type.priceFrom === type.priceTo ? "" : "From "}${e(money(type.priceFrom))}</span></li>`);
  const book = !data.ended && free > 0
    ? `<a class="btn wide" target="_blank" rel="noopener" href="${e(link(`/event/${data.event.id}/exhibit`))}">Book a stall</a>`
    : "";
  const key = `<ul class="key" aria-label="Colours on the map"><li><i class="free"></i>Free</li><li><i class="held"></i>On hold</li><li><i class="sold"></i>Booked</li></ul>`;
  return `<section><h2>Stalls</h2>${plans.length > 0 ? `${book ? `<p class="note">Choose a free stall on the map to book it.</p>` : ""}${key}${plans.map((plan) => hallHtml(plan, data, link)).join("")}` : ""}<ul class="rows">${rows.join("")}</ul>${book}</section>`;
}

export function embedPageHtml(data: EmbedPageData): string {
  // Sales that start on the organizer's website are credited to it, like a tagged share link.
  const link = (path: string) => `${data.siteUrl}${path}${path.includes("?") ? "&" : "?"}utm_source=website`;
  const facts = [data.event.when, data.event.place].filter(Boolean).join(" · ");
  const parts = [data.show !== "stalls" ? ticketsHtml(data, link) : "", data.show !== "tickets" ? stallsHtml(data, link) : ""].join("");
  const body = data.ended ? `<p class="note">This event has ended.</p>` : parts || `<p class="note">There is nothing to book here yet.</p>`;
  return documentHtml(data.event.title, `<header><h1>${e(data.event.title)}</h1>${facts ? `<p>${e(facts)}</p>` : ""}</header>${body}<footer><a href="${e(link(`/event/${data.event.id}`))}" target="_blank" rel="noopener">Event details on ExhibitTix</a></footer>`);
}

export function embedMissingHtml(): string {
  return documentHtml("Event not available", `<p class="note">This event is not available right now.</p>`);
}

function documentHtml(title: string, main: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${e(title)}</title>
<link rel="stylesheet" href="/embed/widget.css">
<script src="/embed/widget.js" defer></script>
</head>
<body><main>${main}</main></body>
</html>
`;
}

export const EMBED_CSS = `:root{color-scheme:light;--ink:#09264d;--soft:#4b5d78;--line:#dce4ef;--blue:#0265d3;--free:#1caf55;--held:#f7ab08;--sold:#8a97aa}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
main{padding:16px;max-width:960px;margin:0 auto}
h1{font-size:20px;line-height:1.3;margin:0}
header p{margin:4px 0 0;color:var(--soft)}
h2{font-size:18px;margin:24px 0 8px}
.note{color:var(--soft);margin:8px 0}
ul{list-style:none;margin:0;padding:0}
.rows{border:1px solid var(--line);border-radius:12px}
.rows li{display:flex;align-items:center;gap:12px;padding:12px 16px}
.rows li+li{border-top:1px solid var(--line)}
.what{flex:1;min-width:0;overflow-wrap:anywhere}
.what strong,.desc,.few{display:block}
.desc{color:var(--soft);font-size:14px}
.few{color:#744706;font-size:14px}
.price{font-weight:600;white-space:nowrap}
.off{color:var(--soft);font-size:14px;min-width:104px;text-align:center}
.btn{display:inline-block;min-width:104px;padding:10px 16px;border-radius:10px;background:var(--blue);color:#fff;font-weight:600;text-align:center;text-decoration:none}
.btn:hover{background:#0255b1}
.wide{display:block;margin-top:12px}
a:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
figure{margin:12px 0}
figcaption{font-weight:600;margin-bottom:4px}
.map{overflow:auto;border:1px solid var(--line);border-radius:12px;background:#f9fbfd}
svg{display:block;width:100%;min-width:560px;height:auto;max-height:80vh}
.stall{stroke-width:1.5;vector-effect:non-scaling-stroke}
.free{fill:#d2efdd;stroke:var(--free);background:#d2efdd;border-color:var(--free)}
.held{fill:#fdeece;stroke:var(--held);background:#fdeece;border-color:var(--held)}
.sold{fill:#e3e7ed;stroke:var(--sold);background:#e3e7ed;border-color:var(--sold)}
svg a:hover .stall,svg a:focus-visible .stall{fill:#a5dfbb;stroke-width:3}
.label{fill:var(--ink);font-weight:600;pointer-events:none}
.el{fill:#eef2f8;stroke:var(--line)}
.ellabel{fill:var(--soft)}
.key{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:14px;color:var(--soft)}
.key li{display:flex;align-items:center;gap:6px}
.key i{width:14px;height:14px;border:1px solid;border-radius:3px}
footer{margin-top:16px;font-size:14px}
footer a{color:var(--blue)}
@media (max-width:480px){main{padding:12px}.rows li{flex-wrap:wrap}.what{flex:1 1 60%}.rows .btn{flex:1 1 100%}.off{min-width:0}}
`;

/** Inside the frame: keeps stock fresh and tells the website around it how tall the page is. */
export const EMBED_WIDGET_JS = `(function(){
var main=document.querySelector("main");
function size(){if(window.parent!==window)window.parent.postMessage({exhibittixEmbedHeight:Math.ceil(main.getBoundingClientRect().height)},"*")}
if(window.ResizeObserver)new ResizeObserver(size).observe(main);
window.addEventListener("load",size);
function refresh(){
if(document.hidden||main.contains(document.activeElement))return;
fetch(location.href,{credentials:"omit"}).then(function(r){return r.ok?r.text():null}).then(function(html){
if(!html||main.contains(document.activeElement))return;
var next=new DOMParser().parseFromString(html,"text/html").querySelector("main");
if(!next||next.innerHTML===main.innerHTML)return;
var left=[].map.call(main.querySelectorAll(".map"),function(m){return m.scrollLeft});
main.innerHTML=next.innerHTML;
[].forEach.call(main.querySelectorAll(".map"),function(m,i){m.scrollLeft=left[i]||0});
}).catch(function(){})}
setInterval(refresh,60000);
})();
`;

/** On the organizer's website: makes each frame as tall as its content. Only messages from our own frames count. */
export const EMBED_RESIZE_JS = `(function(){
if(window.exhibittixEmbed)return;window.exhibittixEmbed=true;
var origin=new URL(document.currentScript.src).origin;
window.addEventListener("message",function(ev){
var height=ev.origin===origin&&ev.data&&Number(ev.data.exhibittixEmbedHeight);
if(!height||height<0)return;
[].forEach.call(document.getElementsByTagName("iframe"),function(f){if(f.contentWindow===ev.source)f.style.height=Math.min(Math.ceil(height),20000)+"px"});
});
})();
`;
