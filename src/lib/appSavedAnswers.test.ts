import { beforeEach, describe, expect, it } from "vitest";
import { answerKind, createSavedAnswers, PUBLIC_LIMIT, type Disk } from "../../mobile/web/savedAnswers";

const TICKET = "/api/event-tickets/0b9f3c1e-aaaa-bbbb-cccc-1234567890ab";
const EVENT = (n: number) => `/api/public/events/event-number-${n}`;
class Refused extends Error {}
const down = () => Promise.reject(new Error("no internet"));
const never = () => new Promise<never>(() => undefined);

let files: Map<string, string>;
let person: string | null;
let answers: ReturnType<typeof createSavedAnswers>;
const disk = (): Disk => ({
  read: async (name) => files.get(name) ?? null,
  write: async (name, text) => void files.set(name, text),
  remove: async (name) => void files.delete(name),
  list: async () => [...files.keys()],
});
const make = (more = {}) => createSavedAnswers({ disk: disk(), who: () => person, unreachable: (e) => !(e instanceof Refused), slowMs: 20, ...more });
/** Everything written so far. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => {
  files = new Map();
  person = "asha";
  answers = make();
});

describe("answers kept on the phone", () => {
  it("keeps only tickets, the signed-in person and hall maps", () => {
    for (const path of ["/api/auth/me", "/api/event-tickets/mine", TICKET, `${TICKET}/qr`, `${TICKET}/seat`]) expect(answerKind(path)).toBe("private");
    for (const path of [EVENT(1), `${EVENT(1)}/sessions`, "/api/public/exhibitions/abcdefgh/floor-plans"]) expect(answerKind(path)).toBe("public");
    for (const path of ["/api/payments/1", `${TICKET}/pdf`, "/api/public/events", "/api/organizer/leads", `${TICKET}/seat-change`]) expect(answerKind(path)).toBeNull();
  });

  it("opens a ticket without internet, in the next start of the app too, and says how old it is", async () => {
    const before = Date.now();
    await answers.answerOrSaved(TICKET, async () => ({ code: "A1" }));
    expect(answers.answerSavedAt(TICKET)).toBeNull();
    await settled();
    answers = make();
    expect(await answers.answerOrSaved(TICKET, down)).toEqual({ code: "A1" });
    expect(answers.answerSavedAt(TICKET)).toBeGreaterThanOrEqual(before);
    expect(await answers.answerOrSaved(TICKET, async () => ({ code: "A2" }))).toEqual({ code: "A2" });
    expect(answers.answerSavedAt(TICKET)).toBeNull();
  });

  it("does not wait for a very slow answer when there is a copy, and waits when there is none", async () => {
    await answers.answerOrSaved(TICKET, async () => ({ code: "A1" }));
    expect(await answers.answerOrSaved(TICKET, never)).toEqual({ code: "A1" });
    const late = () => new Promise((resolve) => setTimeout(() => resolve({ code: "late" }), 40));
    expect(await answers.answerOrSaved(`${TICKET}/qr`, late)).toEqual({ code: "late" });
  });

  it("drops the copy when the server refuses, and reports the refusal", async () => {
    await answers.answerOrSaved(TICKET, async () => ({ code: "A1" }));
    await expect(answers.answerOrSaved(TICKET, () => Promise.reject(new Refused("not yours")))).rejects.toThrow("not yours");
    await expect(answers.answerOrSaved(TICKET, down)).rejects.toThrow("no internet");
  });

  it("never shows one person's ticket to the next, even when a save was still on its way", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const slow = answers.answerOrSaved(`${TICKET}/qr`, () => new Promise((resolve) => (finish = resolve)));
    await answers.answerOrSaved(TICKET, async () => ({ code: "A1" }));
    await answers.answerOrSaved(EVENT(1), async () => ({ name: "Expo" }));
    person = null;
    void answers.forgetPrivate();
    finish({ qrImage: "x" });
    await slow;
    await settled();
    expect([...files.keys()].filter((name) => name.startsWith("private"))).toEqual([]);
    await expect(answers.answerOrSaved(TICKET, down)).rejects.toThrow();
    // A public hall map belongs to nobody.
    expect(await answers.answerOrSaved(EVENT(1), down)).toEqual({ name: "Expo" });
  });

  it("does not keep a private answer of someone who is not signed in", async () => {
    person = null;
    await answers.answerOrSaved(TICKET, async () => ({ code: "A1" }));
    await settled();
    expect(files.size).toBe(0);
  });

  it("keeps the maps of events with a ticket, and only the latest of the others", async () => {
    answers.keepMapsOf([EVENT(0)]);
    for (let n = 0; n <= PUBLIC_LIMIT + 3; n++) {
      await answers.answerOrSaved(EVENT(n), async () => ({ n }));
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    await settled();
    expect(files.size).toBe(PUBLIC_LIMIT + 1);
    expect(await answers.answerOrSaved(EVENT(0), down)).toEqual({ n: 0 });
    await expect(answers.answerOrSaved(EVENT(1), down)).rejects.toThrow();
  });

  it("does not trust a damaged file", async () => {
    await answers.answerOrSaved(TICKET, async () => ({ code: "A1" }));
    await settled();
    for (const name of files.keys()) files.set(name, "{half");
    await expect(answers.answerOrSaved(TICKET, down)).rejects.toThrow("no internet");
  });
});
