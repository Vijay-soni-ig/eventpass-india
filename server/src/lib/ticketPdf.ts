import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import type { TicketSeat } from "./ticketSeat";

/**
 * The downloadable ticket: one A4 page with an entry pass (event, when, where, holder, a large QR)
 * and three short steps for the day. A ticket with a seat gets a second page with the hall and the seat marked on it. It draws only facts we store; nothing on it is invented.
 *
 * Text goes through Noto Sans (bundled with the server), so rupee signs and names in Devanagari
 * print correctly. Characters from other scripts are replaced with "?" rather than printed as junk.
 */

export type FontKey = "latin" | "ext" | "dev";
export type Weight = "regular" | "bold";

export const FONT_FILES: Record<`${FontKey}-${Weight}`, string> = {
  "latin-regular": "@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff",
  "latin-bold": "@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff",
  "ext-regular": "@fontsource/noto-sans/files/noto-sans-latin-ext-400-normal.woff",
  "ext-bold": "@fontsource/noto-sans/files/noto-sans-latin-ext-700-normal.woff",
  "dev-regular": "@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff",
  "dev-bold": "@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff",
};
const MONO = "Courier-Bold";

const INK = "#0e1b3d";
const MUTED = "#56627f";
const BLUE = "#0a3a8f";
const YELLOW = "#ffb800";
const PAPER = "#e6edfb";
const LINE = "#cfd7ea";

export type TicketPdfInput = {
  eventTitle: string;
  ticketTypeName: string;
  /** "Sat 20 Mar 2027" style, already formatted for the reader. */
  dateText: string;
  /** "10:00 am" style, or null when the event has no set times. */
  startTimeText: string | null;
  endTimeText: string | null;
  place: string | null;
  attendeeName: string;
  ticketCode: string;
  /** What the QR code encodes. */
  qrPayload: string;
  /** "INR 499" style, or null for a free ticket. */
  paidText: string | null;
  orderRef: string;
  refundPolicy: string | null;
  /** The organizer's description of the event, shortened on the page. */
  description: string | null;
  /** A link that opens the venue in a map, or null. */
  mapsUrl: string | null;
  /** The seat of this ticket and the hall around it, or null for a ticket without one. */
  seat?: TicketSeat | null;
};

function scriptOf(char: string): FontKey | null {
  const cp = char.codePointAt(0) ?? 0;
  if (cp === 0x20B9) return "dev";
  if ((cp >= 0x0100 && cp <= 0x024F) || (cp >= 0x1E00 && cp <= 0x1EFF) || (cp >= 0x20A0 && cp <= 0x20CF && cp !== 0x20AC)) return "ext";
  if (cp <= 0x00FF || cp === 0x20AC || (cp >= 0x0250 && cp <= 0x036F) || (cp >= 0x2000 && cp <= 0x206F)) return "latin";
  if (cp >= 0x0900 && cp <= 0x097F) return "dev";
  return null;
}

export type Run = { font: FontKey; text: string };

export function toRuns(text: string): Run[] {
  const runs: Run[] = [];
  for (const char of text.normalize("NFC")) {
    if (char === "\n" || char === "\r" || char === "\t") continue;
    let font = scriptOf(char);
    let out = char;
    if (!font) { font = "latin"; out = "?"; }
    // Spaces, digits and common punctuation always use the Latin font: the other fonts have no glyphs for them.
    if (/[ 0-9.,:;()\-/]/.test(out)) font = "latin";
    const last = runs[runs.length - 1];
    if (last && last.font === font) last.text += out;
    else runs.push({ font, text: out });
  }
  return runs;
}

export function renderEventTicketPdf(input: TicketPdfInput): Promise<Buffer> {
  return renderEventTicketsPdf([input]);
}

/** Several tickets in one file, for example a whole order to print at the counter. */
export async function renderEventTicketsPdf(inputs: TicketPdfInput[]): Promise<Buffer> {
  const doc = new PDFDocument({
    autoFirstPage: false,
    info: { Title: `${inputs.length === 1 ? "Ticket" : "Tickets"}: ${inputs[0].eventTitle}`.slice(0, 200), Author: "ExhibitTix", Subject: "Entry ticket" },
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

  /** One line of text at (x, y), optionally cut with an ellipsis to fit `maxWidth`. */
  const line = (text: string, x: number, y: number, o: { size: number; weight?: Weight; color?: string; maxWidth?: number; align?: "left" | "center" | "right" }) => {
    const weight = o.weight ?? "regular";
    let runs = toRuns(text);
    if (o.maxWidth && widthOf(runs, o.size, weight) > o.maxWidth) {
      const cut = Array.from(runs.map((r) => r.text).join(""));
      while (cut.length > 1 && widthOf(toRuns(cut.join("") + "…"), o.size, weight) > o.maxWidth) cut.pop();
      runs = toRuns(cut.join("") + "…");
    }
    const total = widthOf(runs, o.size, weight);
    let cursor = o.align === "center" && o.maxWidth ? x + (o.maxWidth - total) / 2 : o.align === "right" && o.maxWidth ? x + o.maxWidth - total : x;
    doc.fillColor(o.color ?? INK);
    for (const run of runs) {
      doc.font(`${run.font}-${weight}`).fontSize(o.size).text(run.text, cursor, y, { lineBreak: false });
      cursor += doc.widthOfString(run.text);
    }
    return total;
  };

  /** Wraps on spaces into at most `maxLines` lines; the last line is cut with an ellipsis. Returns lines used. */
  const wrapped = (text: string, x: number, y: number, o: { size: number; lineHeight: number; weight?: Weight; color?: string; maxWidth: number; maxLines: number }) => {
    const weight = o.weight ?? "regular";
    const words = text.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (widthOf(toRuns(candidate), o.size, weight) <= o.maxWidth || !current) current = candidate;
      else { lines.push(current); current = word; }
    }
    if (current) lines.push(current);
    const shown = lines.slice(0, o.maxLines);
    if (lines.length > o.maxLines) shown[o.maxLines - 1] = `${shown[o.maxLines - 1]} …`;
    shown.forEach((value, index) => line(value, x, y + index * o.lineHeight, { size: o.size, weight, color: o.color, maxWidth: o.maxWidth }));
    return shown.length;
  };

  const label = (text: string, x: number, y: number, maxWidth?: number) =>
    line(text.toUpperCase(), x, y, { size: 7.5, weight: "bold", color: MUTED, maxWidth });

  for (const input of inputs) {
    const qrPng = await QRCode.toBuffer(input.qrPayload, { errorCorrectionLevel: "M", margin: 1, width: 480, type: "png" });
    doc.addPage({ size: "A4", margin: 0 });

    // ---- Page header
    doc.rect(0, 0, 595.28, 841.89).fill("#ffffff");
    line("ExhibitTix", 36, 38, { size: 17, weight: "bold", color: "#0a5bd6" });
    line("Print it or show it on your phone", 300, 43, { size: 9, color: MUTED, maxWidth: 259, align: "right" });

    // ---- The pass
    const cardX = 28, cardY = 78, cardW = 539, cardH = 330, stubX = cardX + 385;
    doc.save().roundedRect(cardX, cardY, cardW, cardH, 18).clip();
    doc.rect(cardX, cardY, cardW, cardH).fill(PAPER);
    // header block with decoration
    doc.rect(cardX, cardY, 385, 118).fill(BLUE);
    doc.save().rect(cardX, cardY, 385, 118).clip();
    doc.polygon([cardX + 262, cardY - 30], [cardX + 392, cardY - 30], [cardX + 336, cardY + 66]).fillOpacity(0.92).fill(YELLOW);
    doc.polygon([cardX + 250, cardY - 10], [cardX + 300, cardY - 10], [cardX + 276, cardY + 38]).fillOpacity(0.18).fill("#ffffff");
    doc.polygon([cardX + 340, cardY + 60], [cardX + 400, cardY + 60], [cardX + 372, cardY + 130]).fillOpacity(0.12).fill("#ffffff");
    doc.fillOpacity(1).restore();
    line(`ENTRY PASS · ${input.ticketTypeName}`.toUpperCase(), cardX + 26, cardY + 22, { size: 8, weight: "bold", color: "#cfe0ff", maxWidth: 250 });
    const titleLines = wrapped(input.eventTitle, cardX + 26, cardY + 40, { size: 22, lineHeight: 27, weight: "bold", color: "#ffffff", maxWidth: 270, maxLines: 2 });
    void titleLines;
    // white body
    doc.save().roundedRect(cardX, cardY + 100, 385, cardH - 100, 16).fill("#ffffff").restore();
    doc.rect(cardX, cardY + 130, 385, cardH - 130).fill("#ffffff");
    const bodyY = cardY + 122;
    if (input.startTimeText || input.endTimeText) {
      label("Doors open", cardX + 26, bodyY);
      line(input.startTimeText ?? input.dateText, cardX + 26, bodyY + 12, { size: 22, weight: "bold", maxWidth: 140 });
      label("Closes", cardX + 220, bodyY, 140);
      line(input.endTimeText ?? "", cardX + 220, bodyY + 12, { size: 22, weight: "bold", maxWidth: 140 });
      doc.save().dash(3, { space: 3 }).lineWidth(1.2).strokeColor(LINE).moveTo(cardX + 170, bodyY + 26).lineTo(cardX + 212, bodyY + 26).stroke().restore();
    } else {
      label("Date", cardX + 26, bodyY);
      line(input.dateText, cardX + 26, bodyY + 12, { size: 22, weight: "bold", maxWidth: 330 });
    }
    const rowY = bodyY + 52;
    if (input.startTimeText || input.endTimeText) {
      label("Date", cardX + 26, rowY);
      line(input.dateText, cardX + 26, rowY + 11, { size: 12, weight: "bold", maxWidth: 160 });
    }
    label("Where", cardX + 200, rowY, 160);
    wrapped(input.place ?? "See the event page", cardX + 200, rowY + 11, { size: 11, lineHeight: 14, weight: "bold", maxWidth: 170, maxLines: 2 });
    const holderY = rowY + 44;
    label("Ticket holder", cardX + 26, holderY);
    const holderW = Math.min(
      widthOf(toRuns(input.attendeeName), 17, "bold") + 8,
      330,
    );
    doc.rect(cardX + 24, holderY + 28, holderW, 6).fill(YELLOW);
    line(input.attendeeName, cardX + 28, holderY + 10, { size: 17, weight: "bold", maxWidth: 326 });
    const metaParts = [`Booking ${input.orderRef}`, input.paidText ? `Paid ${input.paidText}` : "Free ticket"];
    line(metaParts.join("  ·  "), cardX + 26, holderY + 44, { size: 8.5, color: MUTED, maxWidth: 340 });
    doc.restore();

    // stub: dashed tear line, notches, QR
    doc.save().roundedRect(cardX, cardY, cardW, cardH, 18).clip();
    doc.rect(stubX, cardY, cardX + cardW - stubX, cardH).fill("#ffffff");
    doc.save().dash(4, { space: 4 }).lineWidth(1.4).strokeColor(LINE).moveTo(stubX, cardY + 14).lineTo(stubX, cardY + cardH - 14).stroke().restore();
    doc.restore();
    doc.circle(stubX, cardY, 11).fill("#ffffff");
    doc.circle(stubX, cardY + cardH, 11).fill("#ffffff");
    const stubW = cardX + cardW - stubX;
    const qrSize = 128;
    const qrX = stubX + (stubW - qrSize) / 2;
    const qrY = cardY + 62;
    doc.roundedRect(qrX - 6, qrY - 6, qrSize + 12, qrSize + 12, 10).lineWidth(2).strokeColor(INK).stroke();
    doc.image(qrPng, qrX, qrY, { width: qrSize, height: qrSize });
    doc.font(MONO).fontSize(11).fillColor(INK).text(input.ticketCode, stubX, qrY + qrSize + 22, { width: stubW, align: "center", lineBreak: false });
    line("Scan once at the gate", stubX, qrY + qrSize + 42, { size: 8, color: MUTED, maxWidth: stubW, align: "center" });
    line("ADMIT ONE", stubX, cardY + 26, { size: 9, weight: "bold", color: MUTED, maxWidth: stubW, align: "center" });

    // ---- Three steps
    const stepsY = cardY + cardH + 28;
    const stepW = (539 - 2 * 12) / 3;
    const steps: Array<[string, string]> = [
      ["Go to the venue", input.place ? `${input.place}. Check the event page for gate and parking details.` : "Check the event page for the address, gates and parking."],
      ["Show this QR", "On your phone or printed. Each ticket is checked in once, so do not share a photo of it."],
      ["Keep it handy", "Save this PDF on your phone. It works with no signal at the gate."],
    ];
    steps.forEach(([title, body], index) => {
      const x = cardX + index * (stepW + 12);
      doc.roundedRect(x, stepsY, stepW, 112, 12).fill("#f2f5fc");
      line(String(index + 1), x + 14, stepsY + 10, { size: 20, weight: "bold", color: "#0a5bd6" });
      line(title, x + 14, stepsY + 40, { size: 10.5, weight: "bold", maxWidth: stepW - 28 });
      wrapped(body, x + 14, stepsY + 56, { size: 8.5, lineHeight: 11.5, color: MUTED, maxWidth: stepW - 28, maxLines: 4 });
    });

    // ---- About, venue link and refund policy (the organizer's own words, shortened)
    let nextY = stepsY + 112 + 26;
    if (input.description && input.description.trim()) {
      label("About this event", cardX, nextY);
      const used = wrapped(input.description.trim().replace(/\s+/g, " "), cardX, nextY + 13, { size: 9.5, lineHeight: 13.5, color: INK, maxWidth: 539, maxLines: 6 });
      nextY += 13 + used * 13.5 + 20;
    }
    if (input.mapsUrl && input.place) {
      label("Find the venue", cardX, nextY);
      const linkText = `Open ${input.place} in maps`;
      const w = line(linkText, cardX, nextY + 13, { size: 9.5, weight: "bold", color: "#0a5bd6", maxWidth: 539 });
      doc.link(cardX, nextY + 11, Math.min(w, 539), 14, input.mapsUrl);
      nextY += 13 + 14 + 20;
    }
    if (input.refundPolicy && input.refundPolicy.trim()) {
      label("Refund policy for this event", cardX, nextY);
      wrapped(input.refundPolicy.trim().replace(/\s+/g, " "), cardX, nextY + 13, { size: 8.5, lineHeight: 11.5, color: MUTED, maxWidth: 539, maxLines: 5 });
    }

    const footer = () => {
      doc.save().lineWidth(0.6).strokeColor(LINE).moveTo(cardX, 790).lineTo(cardX + cardW, 790).stroke().restore();
      line("Issued by ExhibitTix for the organizer of this event.", cardX, 800, { size: 8, color: MUTED, maxWidth: 380 });
      line(`Ticket ${input.ticketCode}`, cardX + 380, 800, { size: 8, color: MUTED, maxWidth: 159, align: "right" });
    };
    footer();

    // ---- The seat, on a page of its own
    const placed = (input.seat?.seats ?? []).flatMap((seat) => (seat.x === null || seat.y === null ? [] : [{ id: seat.id, section: seat.section, x: seat.x, y: seat.y }]));
    const mine = placed.find((seat) => seat.id === input.seat?.seatId);
    if (input.seat && mine) {
      const { layout, label: seatName, directions, alsoMine } = input.seat;
      doc.addPage({ size: "A4", margin: 0 });
      line("Find your seat", cardX, 38, { size: 17, weight: "bold", color: "#0a5bd6" });
      line(input.eventTitle, cardX, 64, { size: 10, color: MUTED, maxWidth: cardW });
      line(seatName, cardX, 88, { size: 20, weight: "bold", maxWidth: cardW });
      let mapTop = 120;
      for (const step of directions) mapTop += 14 * wrapped(step, cardX, mapTop, { size: 10, lineHeight: 14, maxWidth: cardW, maxLines: 2 });
      mapTop += 12;
      const box = { x: cardX, y: mapTop, w: cardW, h: 740 - mapTop };
      doc.roundedRect(box.x, box.y, box.w, box.h, 12).fill("#f2f5fc");
      const left = Math.min(layout.stageX, ...placed.map((seat) => seat.x - 16));
      const right = Math.max(layout.stageX + layout.stageWidth, ...placed.map((seat) => seat.x + 16));
      const top = Math.min(layout.stageY, ...placed.map((seat) => seat.y - 16));
      const bottom = Math.max(layout.stageY + layout.stageHeight, ...placed.map((seat) => seat.y + 16));
      const scale = Math.min((box.w - 40) / (right - left), (box.h - 48) / (bottom - top), 0.9);
      const px = (x: number) => box.x + (box.w - (right - left) * scale) / 2 + (x - left) * scale;
      const py = (y: number) => box.y + 28 + (box.h - 48 - (bottom - top) * scale) / 2 + (y - top) * scale;
      doc.roundedRect(px(layout.stageX), py(layout.stageY), layout.stageWidth * scale, layout.stageHeight * scale, 4).fill("#c3cde3");
      const stageText = Math.min(9, Math.max(5, layout.stageHeight * scale * 0.5));
      line(layout.stageLabel, px(layout.stageX), py(layout.stageY + layout.stageHeight / 2) - stageText * 0.7, { size: stageText, weight: "bold", maxWidth: layout.stageWidth * scale, align: "center" });
      const size = 26 * scale;
      const others = new Set(alsoMine);
      for (const seat of placed) doc.rect(px(seat.x) - size / 2, py(seat.y) - size / 2, size, size);
      doc.fill("#b4c0db");
      for (const seat of placed) if (others.has(seat.id)) doc.rect(px(seat.x) - size / 2, py(seat.y) - size / 2, size, size).fill("#0a5bd6");
      for (const section of new Set(placed.map((seat) => seat.section))) {
        const own = placed.filter((seat) => seat.section === section);
        const x = own.reduce((sum, seat) => sum + seat.x, 0) / own.length;
        const near = own.filter((seat) => Math.abs(seat.x - x) < 70);
        const y = Math.min(...(near.length > 0 ? near : own).map((seat) => seat.y));
        line(section, px(x) - 70, py(y) - size / 2 - 11, { size: 7.5, weight: "bold", maxWidth: 140, align: "center" });
      }
      // The seat itself: a yellow square with a dark ring, big enough to find in a hall of thousands and on a black and white print.
      const at = { x: px(mine.x), y: py(mine.y) };
      const mark = Math.max(size, 7);
      doc.rect(at.x - mark / 2, at.y - mark / 2, mark, mark).fillAndStroke(YELLOW, INK);
      doc.circle(at.x, at.y, mark * 1.3 + 3).lineWidth(2).strokeColor(INK).stroke();
      line(alsoMine.length > 0 ? "The ring marks this ticket's seat. Darker seats are the others you booked." : "The ring marks your seat.", cardX, 752, { size: 9, color: MUTED, maxWidth: cardW });
      footer();
    }
  }

  doc.end();
  return finished;
}
