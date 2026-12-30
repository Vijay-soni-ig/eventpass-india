/**
 * Answers of the server kept on the phone, so a ticket, its QR code and the hall map open without internet.
 *
 * Only the paths in PRIVATE and PUBLIC are kept. Private ones belong to the person who is signed in and go when they
 * sign out. Nothing here lets anyone in: the gate always asks the server.
 */
const ID = "[A-Za-z0-9-]{8,64}";
const PRIVATE = [
  /^\/api\/auth\/me$/,
  /^\/api\/event-tickets\/mine$/,
  new RegExp(`^/api/event-tickets/${ID}(/qr|/seat)?$`),
  /^\/api\/exhibition-routes\/mine$/,
  new RegExp(`^/api/exhibition-routes/${ID}$`),
];
const PUBLIC = [new RegExp(`^/api/public/events/${ID}(/sessions)?$`), new RegExp(`^/api/public/exhibitions/${ID}(/floor-plans)?$`)];
/** Public answers kept besides those of the events the person has a ticket for. */
export const PUBLIC_LIMIT = 24;
/** With a saved copy at hand, a slower answer than this is not waited for. */
export const SLOW_MS = 6000;

export interface Disk {
  read(name: string): Promise<string | null>;
  write(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
  list(): Promise<string[]>;
}

export interface SavedAnswersOptions {
  disk: Disk;
  /** Who is signed in, as something that changes when they change. */
  who: () => string | null;
  /** True when the server could not be reached, false when it answered "no". */
  unreachable: (error: unknown) => boolean;
  /** Last touch before an answer is written, such as putting a picture in it. */
  prepare?: (path: string, body: unknown) => Promise<unknown>;
  slowMs?: number;
}

type Kind = "private" | "public";
type Saved = { path: string; at: number; body: unknown };

export function answerKind(path: string): Kind | null {
  if (PRIVATE.some((rule) => rule.test(path))) return "private";
  if (PUBLIC.some((rule) => rule.test(path))) return "public";
  return null;
}

export const fileName = (kind: Kind, path: string) => `${kind}${path.replace(/[^A-Za-z0-9-]/g, "_")}.json`;

export function createSavedAnswers({ disk, who, unreachable, prepare, slowMs = SLOW_MS }: SavedAnswersOptions) {
  /** Paths whose last answer came from the phone, and when that copy was saved. */
  const shown = new Map<string, number>();
  let keep = new Set<string>();
  // One write at a time, so a sign-out can never be overtaken by a save that began before it.
  let queue: Promise<unknown> = Promise.resolve();
  const next = <T>(work: () => Promise<T>): Promise<T | undefined> => {
    const run = queue.then(work).catch(() => undefined);
    queue = run;
    return run;
  };

  const read = async (kind: Kind, path: string): Promise<Saved | null> => {
    try {
      const text = await disk.read(fileName(kind, path));
      const saved = text ? (JSON.parse(text) as Saved) : null;
      return saved && saved.path === path ? saved : null;
    } catch {
      return null;
    }
  };

  const save = (kind: Kind, path: string, body: unknown, owner: string | null) =>
    next(async () => {
      if (kind === "private" && (owner === null || who() !== owner)) return;
      const ready = prepare ? await prepare(path, body) : body;
      // Asked again: a picture takes a while, and the person may have signed out meanwhile.
      if (kind === "private" && who() !== owner) return;
      await disk.write(fileName(kind, path), JSON.stringify({ path, at: Date.now(), body: ready } satisfies Saved));
      if (kind === "public") await prune();
    });

  const prune = async () => {
    const names = (await disk.list()).filter((name) => name.startsWith("public"));
    const kept = new Set([...keep].map((path) => fileName("public", path)));
    const spare = names.filter((name) => !kept.has(name));
    if (spare.length <= PUBLIC_LIMIT) return;
    const dated = await Promise.all(spare.map(async (name) => {
      try {
        return { name, at: (JSON.parse((await disk.read(name)) ?? "{}") as Partial<Saved>).at ?? 0 };
      } catch {
        return { name, at: 0 };
      }
    }));
    dated.sort((a, b) => b.at - a.at);
    for (const { name } of dated.slice(PUBLIC_LIMIT)) await disk.remove(name);
  };

  async function answerOrSaved<T>(path: string, live: () => Promise<T>): Promise<T> {
    const kind = answerKind(path);
    if (!kind) return live();
    const owner = who();
    const fresh = live().then((body) => {
      shown.delete(path);
      void save(kind, path, body, owner);
      return body;
    });
    // Handled below; without this a failure after the saved copy was used would be reported as an error of the page.
    fresh.catch(() => undefined);

    const fromPhone = async (): Promise<Saved | null> => {
      // Whatever is still being written counts too.
      await queue;
      if (kind === "private" && (owner === null || who() !== owner)) return null;
      const saved = await read(kind, path);
      if (saved) shown.set(path, saved.at);
      return saved;
    };
    const SLOW = Symbol("slow");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const first = await Promise.race([fresh, new Promise<typeof SLOW>((resolve) => (timer = setTimeout(() => resolve(SLOW), slowMs)))]);
      if (first !== SLOW) return first as T;
    } catch (error) {
      if (unreachable(error)) {
        const saved = await fromPhone();
        if (saved) return saved.body as T;
      } else {
        // The server says it is gone or not theirs: the copy must not outlive that.
        shown.delete(path);
        void next(() => disk.remove(fileName(kind, path)));
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
    const saved = await fromPhone();
    return saved ? (saved.body as T) : fresh;
  }

  return {
    answerOrSaved,
    answerSavedAt: (path: string) => shown.get(path) ?? null,
    forgetPrivate: () => {
      for (const path of [...shown.keys()]) if (answerKind(path) === "private") shown.delete(path);
      return next(async () => {
        for (const name of await disk.list()) if (name.startsWith("private")) await disk.remove(name);
      });
    },
    keepMapsOf: (paths: string[]) => {
      keep = new Set(paths);
    },
  };
}
