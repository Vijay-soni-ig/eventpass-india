import PDFDocument from "pdfkit";
import type { StallInvoice } from "./exhibitorInvoice";
import { FONT_FILES, toRuns, type Run, type Weight } from "./ticketPdf";

/**
 * The stall invoice as a one-page A4 PDF, attached to the "stall booked" email as the receipt.
 * It prints exactly the figures of the invoice page (see exhibitorInvoice.ts); nothing is recalculated.
 * Text goes through the same bundled Noto Sans fonts as the ticket PDF, so the rupee sign prints.
 */

const INK = "#0e1b3d";
const MUTED = "#56627f";
const LINE = "#cfd7ea";
const LEFT = 56;
const RIGHT = 595.28 - 56;

const money = (value: number, currency: string) => {
  const text = value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === "INR" ? `₹${text}` : `${currency} ${text}`;
};
const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const dayText = (iso: string | null) => (iso ? day.format(new Date(iso)) : null);

export function renderStallInvoicePdf(invoice: StallInvoice): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 0, info: { Title: `Invoice ${invoice.invoiceNumber}`, Author: "ExhibitTix" } });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const [key, file] of Object.entries(FONT_FILES)) doc.registerFont(key, require.resolve(file));

  const widthOf = (runs: Run[], size: number, weight: Weight) =>
    runs.reduce((sum, run) => sum + doc.font(`${run.font}-${weight}`).fontSize(size).widthOfString(run.text), 0);

  /** One line at (x, y); `align: "right"` ends the text at x. Cut with an ellipsis past `maxWidth`. */
  const line = (text: string, x: number, y: number, o: { size: number; weight?: Weight; color?: string; align?: "left" | "right"; maxWidth?: number }) => {
    const weight = o.weight ?? "regular";
    let runs = toRuns(text);
    if (o.maxWidth && widthOf(runs, o.size, weight) > o.maxWidth) {
      const cut = Array.from(runs.map((r) => r.text).join(""));
      while (cut.length > 1 && widthOf(toRuns(cut.join("") + "…"), o.size, weight) > o.maxWidth) cut.pop();
      runs = toRuns(cut.join("") + "…");
    }
    let cursor = o.align === "right" ? x - widthOf(runs, o.size, weight) : x;
    doc.fillColor(o.color ?? INK);
    for (const run of runs) {
      doc.font(`${run.font}-${weight}`).fontSize(o.size).text(run.text, cursor, y, { lineBreak: false });
      cursor += doc.widthOfString(run.text);
    }
  };
  const rule = (y: number) => doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.7).strokeColor(LINE).stroke();

  const cur = invoice.currency;
  const statusText = invoice.status === "refunded" ? "Refunded" : invoice.status === "partially_refunded" ? "Partly refunded" : "Paid";

  line("ExhibitTix", LEFT, 44, { size: 12, weight: "bold", color: "#0a5bd6" });
  line("Invoice", LEFT, 70, { size: 26, weight: "bold" });
  line(`Stall booking: ${invoice.exhibition.name}`, LEFT, 104, { size: 11, color: MUTED, maxWidth: 330 });
  line(invoice.invoiceNumber, RIGHT, 74, { size: 11, weight: "bold", align: "right" });
  line(`Issued ${dayText(invoice.issuedAt) ?? ""}`, RIGHT, 92, { size: 10, color: MUTED, align: "right" });
  line(statusText, RIGHT, 110, { size: 10, weight: "bold", align: "right" });
  rule(134);

  // Seller and buyer, side by side.
  const party = (title: string, p: StallInvoice["seller"], x: number) => {
    line(title.toUpperCase(), x, 150, { size: 7.5, weight: "bold", color: MUTED });
    line(p.name, x, 164, { size: 11, weight: "bold", maxWidth: 220 });
    let y = 181;
    for (const text of [p.address, p.gstin ? `GSTIN: ${p.gstin}` : null, p.pan ? `PAN: ${p.pan}` : null]) {
      if (!text) continue;
      line(text, x, y, { size: 9.5, color: MUTED, maxWidth: 220 });
      y += 14;
    }
    return y;
  };
  const endSeller = party("Billed by", invoice.seller, LEFT);
  const endBuyer = party("Billed to", invoice.buyer, 320);

  // Event
  let y = Math.max(endSeller, endBuyer) + 14;
  const where = [invoice.exhibition.venue, invoice.exhibition.city].filter(Boolean).join(", ");
  if (where) { line(where, LEFT, y, { size: 10, color: MUTED, maxWidth: RIGHT - LEFT }); y += 15; }
  const from = dayText(invoice.exhibition.startDate), to = dayText(invoice.exhibition.endDate);
  if (from) { line(to && to !== from ? `${from} to ${to}` : from, LEFT, y, { size: 10, color: MUTED }); y += 15; }

  // Lines
  y += 14;
  line("DESCRIPTION", LEFT, y, { size: 7.5, weight: "bold", color: MUTED });
  line("QTY", 360, y, { size: 7.5, weight: "bold", color: MUTED, align: "right" });
  line("UNIT PRICE", 450, y, { size: 7.5, weight: "bold", color: MUTED, align: "right" });
  line("AMOUNT", RIGHT, y, { size: 7.5, weight: "bold", color: MUTED, align: "right" });
  y += 14; rule(y); y += 9;
  for (const row of invoice.lines) {
    line(row.description, LEFT, y, { size: 10, maxWidth: 270 });
    line(String(row.quantity), 360, y, { size: 10, align: "right" });
    line(money(row.unitPrice, cur), 450, y, { size: 10, align: "right" });
    line(money(row.amount, cur), RIGHT, y, { size: 10, align: "right" });
    y += 20;
  }
  rule(y); y += 12;

  // Totals
  const total = (label: string, value: string, o: { bold?: boolean } = {}) => {
    line(label, 330, y, { size: o.bold ? 12 : 10, weight: o.bold ? "bold" : "regular", color: o.bold ? INK : MUTED });
    line(value, RIGHT, y, { size: o.bold ? 12 : 10, weight: o.bold ? "bold" : "regular", align: "right" });
    y += o.bold ? 22 : 17;
  };
  total("Subtotal", money(invoice.subtotal, cur));
  if (invoice.discount > 0) total("Discount", `-${money(invoice.discount, cur)}`);
  if (invoice.platformFee) total("Platform fee", money(invoice.platformFee.amount, cur));
  if (invoice.tax) total(invoice.tax.percent !== null ? `Tax (${invoice.tax.percent}%)` : "Tax", money(invoice.tax.amount, cur));
  if (invoice.processingFee) total("Payment processing fee", money(invoice.processingFee, cur));
  rule(y - 4); y += 6;
  total("Total", `${money(invoice.total, cur)} ${cur}`, { bold: true });
  if (invoice.refunded > 0) total("Refunded", money(invoice.refunded, cur));
  if (invoice.plan) {
    y += 4;
    line(`Payment plan: ${money(invoice.plan.paid, cur)} of ${money(invoice.plan.stallTotal, cur)} paid, ${money(invoice.plan.left, cur)} left.`, LEFT, y, { size: 9.5, color: MUTED });
    y += 17;
  }

  line(`This is a computer-generated document for payment received through ExhibitTix. Reference ${invoice.invoiceNumber}.`, LEFT, Math.max(y + 24, 140), { size: 9, color: MUTED, maxWidth: RIGHT - LEFT });
  doc.end();
  return finished;
}
