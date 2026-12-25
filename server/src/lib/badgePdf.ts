import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { FONT_FILES, toRuns, type Run, type Weight } from "./ticketPdf";

/**
 * Name badges for the door: the attendee's name large, their company when they gave one, the ticket type on a band
 * at the bottom, and the ticket's QR (exhibitors scan it to capture a lead; at the door it already reads as checked in).
 *
 * Two layouts, both 4 x 3 inch badges (the common badge-holder insert):
 * - "label": one badge per 4 x 3 inch page, for a badge or label printer;
 * - "sheet": six badges per A4 page (2 x 3) with light cut marks, for an office printer.
 */

export type BadgeInput = {
  attendeeName: string;
  company: string | null;
  ticketTypeName: string;
  eventTitle: string;
  ticketCode: string;
  qrPayload: string;
};

export type BadgeLayout = "label" | "sheet";

const BADGE_W = 288; // 4 in
const BADGE_H = 216; // 3 in
const A4_W = 595.28;
const A4_H = 841.89;
const SHEET_COLS = 2;
const SHEET_ROWS = 3;
export const BADGES_PER_SHEET = SHEET_COLS * SHEET_ROWS;

const INK = "#0e1b3d";
const MUTED = "#56627f";
const BAND = "#0a3a8f";
const CUT = "#cfd7ea";

export async function renderBadgesPdf(badges: BadgeInput[], layout: BadgeLayout): Promise<Buffer> {
  const qrImages = await Promise.all(badges.map((badge) => QRCode.toBuffer(badge.qrPayload, { errorCorrectionLevel: "M", margin: 1, width: 300, type: "png" })));

  const doc = new PDFDocument({
    size: layout === "label" ? [BADGE_W, BADGE_H] : "A4",
    margin: 0,
    autoFirstPage: false,
    info: { Title: badges.length === 1 ? `Badge: ${badges[0].attendeeName}`.slice(0, 200) : "Name badges", Author: "ExhibitTix", Subject: "Name badges" },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const [key, file] of Object.entries(FONT_FILES)) doc.registerFont(key, require.resolve(file));

  const widthOf = (runs: Run[], size: number, weight: Weight) =>
    runs.reduce((sum, run) => sum + doc.font(`${run.font}-${weight}`).fontSize(size).widthOfString(run.text), 0);

  const line = (text: string, x: number, y: number, o: { size: number; weight?: Weight; color?: string; maxWidth: number; align?: "left" | "center" }) => {
    const weight = o.weight ?? "regular";
    let runs = toRuns(text);
    if (widthOf(runs, o.size, weight) > o.maxWidth) {
      const cut = Array.from(runs.map((r) => r.text).join(""));
      while (cut.length > 1 && widthOf(toRuns(cut.join("") + "…"), o.size, weight) > o.maxWidth) cut.pop();
      runs = toRuns(cut.join("") + "…");
    }
    const total = widthOf(runs, o.size, weight);
    let cursor = o.align === "center" ? x + (o.maxWidth - total) / 2 : x;
    doc.fillColor(o.color ?? INK);
    for (const run of runs) {
      doc.font(`${run.font}-${weight}`).fontSize(o.size).text(run.text, cursor, y, { lineBreak: false });
      cursor += doc.widthOfString(run.text);
    }
  };

  /** Splits a name into at most two lines that fit, shrinking the size until it does (long names stay readable). */
  const fitName = (name: string, maxWidth: number): { size: number; lines: string[] } => {
    const words = name.trim().split(/\s+/).filter(Boolean);
    for (let size = 26; size >= 14; size -= 2) {
      if (widthOf(toRuns(name), size, "bold") <= maxWidth) return { size, lines: [name.trim()] };
      for (let split = words.length - 1; split >= 1; split -= 1) {
        const first = words.slice(0, split).join(" ");
        const second = words.slice(split).join(" ");
        if (widthOf(toRuns(first), size, "bold") <= maxWidth && widthOf(toRuns(second), size, "bold") <= maxWidth) return { size, lines: [first, second] };
      }
    }
    return { size: 14, lines: [name.trim()] };
  };

  const drawBadge = (badge: BadgeInput, qr: Buffer, x: number, y: number) => {
    const pad = 16;
    const bandH = 34;
    const qrSize = 64;
    const textW = BADGE_W - pad * 2;
    line(badge.eventTitle, x + pad, y + 14, { size: 8.5, weight: "bold", color: MUTED, maxWidth: textW });

    const name = fitName(badge.attendeeName, textW);
    const nameTop = y + 44;
    name.lines.forEach((value, index) => line(value, x + pad, nameTop + index * (name.size + 4), { size: name.size, weight: "bold", maxWidth: textW }));
    const afterName = nameTop + name.lines.length * (name.size + 4) + 4;
    if (badge.company) line(badge.company, x + pad, afterName, { size: 12, color: MUTED, maxWidth: textW - qrSize - 8 });

    // QR bottom right, above the band; ticket code under it in small type.
    const qrX = x + BADGE_W - pad - qrSize;
    const qrY = y + BADGE_H - bandH - qrSize - 8;
    doc.image(qr, qrX, qrY, { width: qrSize, height: qrSize });
    doc.font("Courier").fontSize(6.5).fillColor(MUTED).text(badge.ticketCode, x + pad, y + BADGE_H - bandH - 14, { width: textW - qrSize - 8, lineBreak: false });

    doc.rect(x, y + BADGE_H - bandH, BADGE_W, bandH).fill(BAND);
    line(badge.ticketTypeName.toUpperCase(), x + pad, y + BADGE_H - bandH + 11, { size: 11, weight: "bold", color: "#ffffff", maxWidth: textW, align: "center" });
  };

  if (layout === "label") {
    badges.forEach((badge, index) => {
      doc.addPage({ size: [BADGE_W, BADGE_H], margin: 0 });
      drawBadge(badge, qrImages[index], 0, 0);
    });
  } else {
    const marginX = (A4_W - SHEET_COLS * BADGE_W) / 2;
    const marginY = (A4_H - SHEET_ROWS * BADGE_H) / 2;
    badges.forEach((badge, index) => {
      const slot = index % BADGES_PER_SHEET;
      if (slot === 0) {
        doc.addPage({ size: "A4", margin: 0 });
        // Cut marks around every badge slot.
        doc.save().lineWidth(0.5).strokeColor(CUT).dash(3, { space: 3 });
        for (let c = 0; c <= SHEET_COLS; c += 1) doc.moveTo(marginX + c * BADGE_W, marginY - 10).lineTo(marginX + c * BADGE_W, marginY + SHEET_ROWS * BADGE_H + 10).stroke();
        for (let r = 0; r <= SHEET_ROWS; r += 1) doc.moveTo(marginX - 10, marginY + r * BADGE_H).lineTo(marginX + SHEET_COLS * BADGE_W + 10, marginY + r * BADGE_H).stroke();
        doc.restore();
      }
      const col = slot % SHEET_COLS;
      const row = Math.floor(slot / SHEET_COLS);
      drawBadge(badge, qrImages[index], marginX + col * BADGE_W, marginY + row * BADGE_H);
    });
  }
  if (badges.length === 0) doc.addPage({ size: layout === "label" ? [BADGE_W, BADGE_H] : "A4", margin: 0 });

  doc.end();
  return finished;
}

/** A checkout question that asks for the attendee's company: its answer is printed on the badge. */
export function isCompanyQuestion(label: string): boolean {
  return /\b(company|organi[sz]ation|organisation|firm|employer|business name)\b/i.test(label);
}
