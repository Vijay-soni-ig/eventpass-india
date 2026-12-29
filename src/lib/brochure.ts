import { isPdfFile, openPdf, pdfProblem, PdfConversionError, renderPdfPage } from "@/lib/pdfToImage";

/** Reading a brochure into the "Create exhibition" form: what the server sends back, and how it fills the form. */

export interface Detail<T> {
  value: T | null;
  status: "found" | "check" | "missing";
  from: string | null;
  why: string | null;
}

export interface ExpoDraft {
  name: Detail<string>;
  category: Detail<string>;
  description: Detail<string>;
  venue: Detail<string>;
  city: Detail<string>;
  startDate: Detail<string>;
  endDate: Detail<string>;
  tickets: { name: string; price: Detail<number>; quantity: Detail<number> }[];
  halls: string[];
  stalls: { type: Detail<string>; hall: string | null; size: Detail<string>; price: Detail<number>; quantity: Detail<number> }[];
  faqs: { question: string; answer: string; check: boolean }[];
}

/** One detail the organizer still has to look at. `key` is the id of its field in the form. */
export interface DraftNote {
  key: string;
  label: string;
  step: number;
  status: "check" | "missing";
  from: string | null;
  why: string;
}

export interface DraftForm {
  name: string;
  category: string;
  description: string;
  venue: string;
  city: string;
  startDate: string;
  endDate: string;
  tickets: { name: string; price: string; quantity: string; tax: string }[];
  stallTypes: { name: string; size: string; price: string; quantity: string }[];
  halls: string[];
  faqs: { question: string; answer: string }[];
}

const shown = (n: number | null) => (n === null ? "" : String(n));

/** Puts the draft into the form. What the organizer had typed stays where the brochure says nothing. */
export function applyDraft<F extends DraftForm>(form: F, draft: ExpoDraft): { form: F; notes: DraftNote[]; found: number } {
  const notes: DraftNote[] = [];
  let found = 0;
  const read = <T,>(detail: Detail<T>, key: string, label: string, step: number, missing: string | null, already = false) => {
    if (detail.value !== null) found += 1;
    if (detail.status === "check") notes.push({ key, label, step, status: "check", from: detail.from, why: detail.why ?? "Compare it with your brochure." });
    else if (detail.status === "missing" && missing && !already) notes.push({ key, label, step, status: "missing", from: null, why: missing });
    return detail.value;
  };

  const basics = {
    name: read(draft.name, "exhibition-name", "Name", 1, "Your brochure does not say the name clearly.", Boolean(form.name)) ?? form.name,
    category: read(draft.category, "exhibition-category", "Category", 1, "Choose the category that fits.", Boolean(form.category)) ?? form.category,
    description: read(draft.description, "exhibition-description", "Description", 1, null) ?? form.description,
    city: read(draft.city, "exhibition-city", "City", 2, "Your brochure does not say the city.", Boolean(form.city)) ?? form.city,
    venue: read(draft.venue, "exhibition-venue", "Venue", 2, "Your brochure does not say the venue.", Boolean(form.venue)) ?? form.venue,
    startDate: read(draft.startDate, "exhibition-start-date", "Start date", 2, "Your brochure does not say when it starts.", Boolean(form.startDate)) ?? form.startDate,
    endDate: read(draft.endDate, "exhibition-end-date", "End date", 2, "Your brochure does not say when it ends.", Boolean(form.endDate)) ?? form.endDate,
  };

  const tickets = draft.tickets.map((ticket, i) => ({
    name: ticket.name,
    price: shown(read(ticket.price, `ticket-price-${i}`, `${ticket.name}: price`, 3, "Your brochure does not say the price.")),
    quantity: shown(read(ticket.quantity, `ticket-quantity-${i}`, `${ticket.name}: how many`, 3, "Your brochure does not say how many tickets there are. Left empty, none can be sold.")),
    tax: "0",
  }));

  const stallTypes = draft.stalls.map((stall, i) => {
    const size = stall.size.value;
    const label = `Stall type ${i + 1}${size ? ` (${size})` : ""}`;
    return {
      name: read(stall.type, `stall-type-${i}`, `${label}: type`, 4, "Your brochure does not say the type. We chose Standard.") ?? "standard",
      size: read(stall.size, `stall-size-${i}`, `${label}: size`, 4, "Your brochure does not say the size.") ?? "",
      price: shown(read(stall.price, `stall-price-${i}`, `${label}: price`, 4, "Your brochure does not say the price.")),
      quantity: shown(read(stall.quantity, `stall-quantity-${i}`, `${label}: how many`, 4, "Your brochure does not say how many stalls there are. Left empty, we add one.")),
    };
  });

  draft.faqs.forEach((faq, i) => {
    found += 1;
    if (faq.check) notes.push({ key: `faq-answer-${i}`, label: `Question: ${faq.question}`, step: 5, status: "check", from: null, why: "Compare this answer with your brochure." });
  });
  found += draft.halls.length;

  return {
    form: {
      ...form,
      ...basics,
      tickets: tickets.length > 0 ? tickets : form.tickets,
      stallTypes: stallTypes.length > 0 ? stallTypes : form.stallTypes,
      halls: draft.halls,
      faqs: draft.faqs.map(({ question, answer }) => ({ question, answer })),
    },
    notes,
    found,
  };
}

/** After a row of a list is taken out, the notes of the rows below it move up with them. */
export function notesAfterRemoving(notes: DraftNote[], prefix: string, index: number): DraftNote[] {
  const pattern = new RegExp(`^(${prefix}-.*-)(\\d+)$`);
  return notes.flatMap((note) => {
    const match = pattern.exec(note.key);
    if (!match) return [note];
    const at = Number(match[2]);
    return at === index ? [] : [at > index ? { ...note, key: `${match[1]}${at - 1}`, label: note.label.replace(/^Stall type \d+/, `Stall type ${at}`) } : note];
  });
}

// ---- The file ----

const MAX_PAGES = 30;
const MAX_PICTURES = 6;
const MAX_SIDE = 1800;
/** Fewer letters than this in a whole PDF means it was scanned, so its pages are read as pictures. */
const SCANNED_BELOW = 200;
const PICTURES = ["image/jpeg", "image/png", "image/webp"];

export class BrochureError extends Error {}
export interface BrochureContent { text: string; pictures: File[] }

const asJpeg = (canvas: HTMLCanvasElement, name: string) =>
  new Promise<File>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(new File([blob], name, { type: "image/jpeg" })) : reject(new BrochureError("This picture could not be read. Try another file, or paste the text."))), "image/jpeg", 0.82),
  );

function smaller(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new BrochureError("This picture could not be read. Try another file, or paste the text.");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** The words of a brochure, or pictures of its pages when it has no words to read (a photo or a scan). */
export async function readBrochureFile(file: File): Promise<BrochureContent> {
  if (!isPdfFile(file)) {
    if (!PICTURES.includes(file.type)) throw new BrochureError("Use a PDF, JPG, PNG or WebP file, or paste the text.");
    try {
      const picture = await createImageBitmap(file);
      return { text: "", pictures: [await asJpeg(smaller(picture, picture.width, picture.height), "brochure.jpg")] };
    } catch {
      throw new BrochureError("This picture could not be read. Try another file, or paste the text.");
    }
  }
  try {
    const { pdf, destroy } = await openPdf(file);
    try {
      if (pdf.numPages > MAX_PAGES) throw new BrochureError(`This PDF has ${pdf.numPages} pages. Use one with at most ${MAX_PAGES}, or paste the part about dates, venue, stalls and prices.`);
      let text = "";
      for (let n = 1; n <= pdf.numPages; n += 1) {
        const { items } = await (await pdf.getPage(n)).getTextContent();
        text += `${items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join("")}\n`;
      }
      if (text.replace(/\s/g, "").length >= SCANNED_BELOW) return { text: text.replace(/[ \t]+/g, " ").trim(), pictures: [] };
      if (pdf.numPages > MAX_PICTURES) throw new BrochureError(`This PDF is a scan with ${pdf.numPages} pages. Use one with at most ${MAX_PICTURES}, or paste the text.`);
      const pictures: File[] = [];
      for (let n = 1; n <= pdf.numPages; n += 1) {
        const { canvas } = await renderPdfPage(await pdf.getPage(n));
        pictures.push(await asJpeg(smaller(canvas, canvas.width, canvas.height), `page-${n}.jpg`));
      }
      return { text: "", pictures };
    } finally {
      await destroy();
    }
  } catch (error) {
    if (error instanceof BrochureError) throw error;
    const problem = pdfProblem(error);
    if (problem instanceof PdfConversionError && /password|too large/i.test(problem.message)) throw new BrochureError(problem.message);
    throw new BrochureError("This PDF could not be read. Try another file, or paste the text.");
  }
}
