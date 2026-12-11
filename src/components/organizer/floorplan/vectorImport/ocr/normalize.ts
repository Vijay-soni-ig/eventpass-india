/** One recognised stall label. `confidence` is the recogniser's own 0-100 score. */
export interface OcrRead {
  text: string;
  confidence: number;
}

/** Characters a stall number is made of. Anything else in a read is noise from borders, dots or smudges. */
const ALLOWED = /[A-Z0-9\-/.]/;
export const MAX_OCR_CODE_LENGTH = 12;
/** Reads below this score are dropped (the stall gets an automatic number instead of a wrong one). */
export const MIN_CONFIDENCE = 45;
/** Reads at or above this score are trusted enough to define the plan's numbering pattern. */
const TRUSTED_CONFIDENCE = 70;

const LETTER_TO_DIGIT: Record<string, string> = { O: "0", Q: "0", D: "0", I: "1", L: "1", "|": "1", Z: "2", S: "5", G: "6", T: "7", B: "8" };
const DIGIT_TO_LETTER: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "5": "S", "6": "G", "8": "B" };

/** Upper-cases a raw read, drops characters stall numbers never contain and trims stray punctuation. */
export function cleanOcrText(raw: string): string {
  const upper = raw.toUpperCase().replace(/[\s_]+/g, "");
  let out = "";
  for (const ch of upper) {
    if (ALLOWED.test(ch)) out += ch;
    else if (ch === "|" || ch === "!") out += "1"; // a bar the recogniser took for a one
  }
  return out.replace(/^[-/.]+|[-/.]+$/g, "").replace(/([-/.])\1+/g, "$1");
}

/** "A-12" -> "A-99": letters become A, digits 9, separators stay. */
export function shapeOf(text: string): string {
  return text.replace(/[A-Z]/g, "A").replace(/[0-9]/g, "9");
}

function dominantShape(reads: OcrRead[]): string | null {
  const counts = new Map<string, number>();
  for (const read of reads) {
    if (read.confidence < TRUSTED_CONFIDENCE) continue;
    const shape = shapeOf(read.text);
    counts.set(shape, (counts.get(shape) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [shape, count] of counts) {
    if (count > bestCount || (count === bestCount && best !== null && shape.length > best.length)) {
      best = shape;
      bestCount = count;
    }
  }
  // One lucky read does not make a pattern.
  return bestCount >= 2 ? best : null;
}

/** Swaps look-alike characters so `text` matches `shape` (a letter where a digit belongs and the reverse). Null if it cannot. */
function repairToShape(text: string, shape: string): string | null {
  if (text.length !== shape.length) return null;
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const want = shape[i];
    const ch = text[i];
    if (want === "9") {
      if (/[0-9]/.test(ch)) out += ch;
      else if (LETTER_TO_DIGIT[ch]) out += LETTER_TO_DIGIT[ch];
      else return null;
    } else if (want === "A") {
      if (/[A-Z]/.test(ch)) out += ch;
      else if (DIGIT_TO_LETTER[ch]) out += DIGIT_TO_LETTER[ch];
      else return null;
    } else if (ch === want) out += ch;
    else return null;
  }
  return out;
}

/**
 * Turns raw per-stall reads into stall codes. A plan numbers its stalls in one style ("A-12", "104", "B7"), so
 * the style the confident reads agree on is used to repair look-alike mistakes (O for 0, S for 5...) in the shaky
 * ones, and reads that match no style with low confidence are dropped. Anything dropped is simply auto-numbered later.
 */
export function chooseCodes(reads: Map<string, OcrRead | null>): Map<string, string> {
  const cleaned = new Map<string, OcrRead>();
  for (const [id, read] of reads) {
    if (!read) continue;
    const text = cleanOcrText(read.text);
    if (!text || text.length > MAX_OCR_CODE_LENGTH || !/[A-Z0-9]/.test(text)) continue;
    // A lone letter is a stray mark or a legend swatch, not a stall number.
    if (/^[A-Z]$/.test(text)) continue;
    if (read.confidence < MIN_CONFIDENCE) continue;
    cleaned.set(id, { text, confidence: read.confidence });
  }

  const pattern = dominantShape(Array.from(cleaned.values()));
  const codes = new Map<string, string>();
  for (const [id, read] of cleaned) {
    if (!pattern || shapeOf(read.text) === pattern) {
      codes.set(id, read.text);
      continue;
    }
    const repaired = repairToShape(read.text, pattern);
    if (repaired) codes.set(id, repaired);
    // Does not fit the plan's numbering: keep it only when the recogniser was sure.
    else if (read.confidence >= TRUSTED_CONFIDENCE + 10) codes.set(id, read.text);
  }
  return codes;
}

/** Reads at or above this score count as clearly written. */
const WORD_CONFIDENCE = 55;

/**
 * True when a read is a plain word ("CATERING", "REFRESHMENTS", "PARALLEL SESSIONS"), not a stall number.
 * Stall numbers carry a digit; a word of four or more letters in a box is a room or a service point.
 */
export function isWordRead(read: OcrRead | null | undefined): boolean {
  if (!read || read.confidence < WORD_CONFIDENCE) return false;
  // A trailing digit is the recogniser taking an S for a 5 or an I for a 1 at the end of a word.
  return /^[A-Z]{4,}[0-9]?$/.test(cleanOcrText(read.text));
}
