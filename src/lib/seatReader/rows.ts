import { MIN_SEATS, type FoundPlan, type FoundRow, type FoundSeat, type FoundStage, type PlanShape, type PlanText } from "./types";

/** A run of seats side by side, without an aisle in it. */
export interface Run {
  seats: Array<{ x: number; y: number; number: number | null }>;
  /** Letters read together with the numbers ("C12"), when the plan prints them so. */
  row: string | null;
}

const STAGE_WORD = /^(main |the )?(stage|b(ü|u|ue)hne|screen|sc[eè]ne|escenario|palco|podium|toneel|podio|performance area)$/i;
const SCREEN_WORD = /screen/i;
const NO_SECTION = /\b(pit|doors?|access|entrance|exit|office|removable|lift|stairs?)\b/i;
const SIDE_WORD = "left|right|cent(?:re|er)|middle|grand|dress|upper|lower|royal|rear|front|side|links|rechts|mitte|[1-9]";
const SECTION_WORD = /\b(stalls?|balcony|balconies|circle|gallery|mezzanine|orchestra|parkett|parterre|parquet|rang|loges?|box(es)?|balkon|balcon|galerie|platea|choir|tier|terrace|upper|lower|vip|premium|gold|silver|platinum|diamond|recliners?)\b/i;
const TITLE_WORDS = new RegExp(`${SECTION_WORD.source}|\\b(?:${SIDE_WORD})\\b`, "gi");
const NUMBER = /^\d{1,4}$/;
const ROW_NAME = /^(?:row\s+)?([A-Z]{1,3}|[A-Z]{1,2}\s?\d{1,2})$/;
const CODE = /^([A-Z]{1,3})[\s.-]?(\d{1,3})$/;

const median = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
/** The smaller angle between two directions, in degrees. */
const turn = (ax: number, ay: number, bx: number, by: number) => (Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1)))) * 180) / Math.PI;

/** Looks up what is near a place without comparing everything with everything. */
class Grid<T extends { x: number; y: number }> {
  private cells = new Map<string, T[]>();
  constructor(items: T[], private readonly cell: number) {
    for (const item of items) {
      const key = this.key(item.x, item.y);
      const list = this.cells.get(key);
      if (list) list.push(item);
      else this.cells.set(key, [item]);
    }
  }
  private key(x: number, y: number) {
    return `${Math.floor(x / this.cell)}:${Math.floor(y / this.cell)}`;
  }
  near(x: number, y: number, radius: number): T[] {
    const out: T[] = [];
    const reach = Math.ceil(radius / this.cell);
    const [cx, cy] = [Math.floor(x / this.cell), Math.floor(y / this.cell)];
    for (let i = cx - reach; i <= cx + reach; i += 1) {
      for (let j = cy - reach; j <= cy + reach; j += 1) {
        for (const item of this.cells.get(`${i}:${j}`) ?? []) if (Math.hypot(item.x - x, item.y - y) <= radius) out.push(item);
      }
    }
    return out;
  }
}

/** The same lettering drawn twice on one spot (a shadow, a second layer) counts once. */
export function withoutDoubles(texts: PlanText[]): PlanText[] {
  const seen = new Map<string, PlanText[]>();
  return texts.filter((text) => {
    const same = seen.get(text.text) ?? [];
    if (same.some((other) => distance(other, text) < Math.max(text.size, 1) * 0.6)) return false;
    seen.set(text.text, [...same, text]);
    return true;
  });
}

interface Link { a: number; b: number; cost: number; step: number }

/**
 * Joins places into rows. `links` are the possible neighbours, the likeliest first. Every place gets at most one
 * neighbour on each side, a row never bends sharply, and it keeps counting in the same steps.
 */
function joinIntoRuns(places: Array<{ x: number; y: number }>, links: Link[], ordered: boolean): number[][] {
  const neighbours: number[][] = places.map(() => []);
  const after = new Array<boolean>(places.length).fill(false);
  const before = new Array<boolean>(places.length).fill(false);
  const parent = places.map((_, i) => i);
  const step = new Array<number>(places.length).fill(0);
  const root = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  const straight = (at: number, to: number) => {
    for (const other of neighbours[at]) {
      if (turn(places[at].x - places[other].x, places[at].y - places[other].y, places[to].x - places[at].x, places[to].y - places[at].y) > 32) return false;
    }
    return true;
  };
  for (const link of [...links].sort((p, q) => p.cost - q.cost)) {
    const [ra, rb] = [root(link.a), root(link.b)];
    if (ra === rb) continue;
    if (ordered) {
      if (after[link.a] || before[link.b]) continue;
      if ((step[ra] && step[ra] !== link.step) || (step[rb] && step[rb] !== link.step)) continue;
    } else if (neighbours[link.a].length > 1 || neighbours[link.b].length > 1) continue;
    if (!straight(link.a, link.b) || !straight(link.b, link.a)) continue;
    after[link.a] = true;
    before[link.b] = true;
    neighbours[link.a].push(link.b);
    neighbours[link.b].push(link.a);
    parent[ra] = rb;
    step[rb] = link.step;
  }
  const seen = new Set<number>();
  const runs: number[][] = [];
  places.forEach((_, start) => {
    if (seen.has(start) || neighbours[start].length > 1) return;
    const run: number[] = [];
    let at: number | undefined = start;
    while (at !== undefined && !seen.has(at)) {
      seen.add(at);
      run.push(at);
      at = neighbours[at].find((next) => !seen.has(next));
    }
    runs.push(run);
  });
  return runs;
}

/** How far a step from one seat to the next leaves the direction the row runs in there: 0 along it, 1 straight across. */
const astray = (dx: number, dy: number, direction: number) => {
  const turned = Math.atan2(dy, dx) - (direction * Math.PI) / 180;
  return Math.sin(turned) ** 2;
};

/** Rows from printed seat numbers: 5 is beside 6, or beside 7 where one side of the hall is odd and the other even. */
export function runsFromNumbers(texts: PlanText[]): Run[] {
  const seats = texts.filter((text) => NUMBER.test(text.text)).map((text) => ({ ...text, n: Number(text.text), index: 0 })).filter((seat) => seat.n > 0);
  if (seats.length < MIN_SEATS) return [];
  seats.forEach((seat, index) => { seat.index = index; });
  type Seat = (typeof seats)[number];
  const usual = median(seats.map((seat) => seat.size));
  const grid = new Grid(seats, Math.max(usual * 3, 1));
  const follows = (a: Seat, b: Seat) => (b.n - a.n === 1 ? 1 : b.n - a.n === 2 ? 2 : 0);
  const gap = median(seats.flatMap((seat) => {
    const found = grid.near(seat.x, seat.y, usual * 6).filter((other) => follows(seat, other) || follows(other, seat)).map((other) => distance(seat, other));
    return found.length > 0 ? [Math.min(...found)] : [];
  }));
  if (!gap) return [];
  // Longer numbers may be set smaller to fit the seat; numbers of one length are all alike, unless one is a row's name.
  const alike = (a: Seat, b: Seat) => Math.max(a.size, b.size) <= Math.min(a.size, b.size) * (a.text.length === b.text.length ? 1.15 : 1.4);
  const join = (direction: (seat: Seat) => { angle: number; weight: number }) => {
    const links: Link[] = [];
    for (const seat of seats) {
      const own = direction(seat);
      for (const other of grid.near(seat.x, seat.y, gap * 1.8)) {
        const step = follows(seat, other);
        if (!step || !alike(seat, other)) continue;
        const off = astray(other.x - seat.x, other.y - seat.y, own.angle);
        // Where the direction is sure, a step across it is another row.
        if (own.weight >= 1 && off > 0.5) continue;
        links.push({ a: seat.index, b: other.index, cost: distance(seat, other) * (1 + off * own.weight), step });
      }
    }
    return joinIntoRuns(seats, links, true);
  };
  // Lettering is usually written along the row, so its direction is the first guess.
  const first = join((seat) => ({ angle: seat.angle ?? 0, weight: seat.angle ? 0.9 : 0.4 }));
  // The long rows then show which way the seats around them run.
  const guides = first.filter((run) => run.length >= 5).flatMap((run) => run.map((index, at) => {
    const [from, to] = [seats[run[Math.max(0, at - 2)]], seats[run[Math.min(run.length - 1, at + 2)]]];
    return { x: seats[index].x, y: seats[index].y, angle: (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI };
  }));
  const around = new Grid(guides, gap * 2);
  const second = join((seat) => {
    const near = around.near(seat.x, seat.y, gap * 3.5);
    if (near.length < 4) return { angle: seat.angle ?? 0, weight: seat.angle ? 0.9 : 0.4 };
    // Directions are averaged at twice the angle, so that a row and the same row read backwards agree.
    const [c, s] = near.reduce(([p, q], guide) => [p + Math.cos((guide.angle * Math.PI) / 90), q + Math.sin((guide.angle * Math.PI) / 90)], [0, 0]);
    return { angle: (Math.atan2(s, c) * 90) / Math.PI, weight: Math.hypot(c, s) / near.length > 0.85 ? 1.2 : 0.4 };
  });
  return second.map((run) => ({ row: null, seats: run.map((i) => ({ x: seats[i].x, y: seats[i].y, number: seats[i].n })) }));
}

/**
 * Some plans name their rows 1, 2, 3 …, which look like seats. A number just past the end of a row that does not go on
 * counting is such a name, when most rows have one. Returns the numbers that are names.
 */
function numericRowNames(texts: PlanText[], runs: Run[]): Set<PlanText> {
  const names = new Set<PlanText>();
  const long = runs.filter((run) => run.seats.length >= 4);
  const gap = median(long.flatMap((run) => run.seats.slice(1).map((seat, i) => distance(seat, run.seats[i]))));
  if (long.length < 3 || !gap) return names;
  const numbers = texts.filter((text) => /^\d{1,2}$/.test(text.text));
  const inLong = new Set(long.flatMap((run) => run.seats.map((seat) => `${seat.x}|${seat.y}`)));
  let withName = 0;
  const usual = median(numbers.map((text) => text.size));
  for (const run of long) {
    let hit = false;
    for (const first of [true, false]) {
      const end = endOf(run, first, gap);
      const near = numbers.map((text) => {
        const [dx, dy] = [text.x - end.x, text.y - end.y];
        return { text, along: dx * end.dx + dy * end.dy, beside: Math.abs(dx * end.dy - dy * end.dx) };
      }).filter((at) => at.along > gap * 0.4 && at.along < gap * 3 && at.beside < gap * 0.6 && !inLong.has(`${at.text.x}|${at.text.y}`))
        // The next seat of the row, cut off from it by a mistake, is not a name.
        .filter((at) => at.along > gap * 1.8 || Math.abs(Number(at.text.text) - (end.number ?? 0)) > 2 || at.text.size < usual * 0.85).sort((a, b) => a.along - b.along)[0];
      if (near) { names.add(near.text); hit = true; }
    }
    if (hit) withName += 1;
  }
  return withName >= long.length * 0.5 && new Set([...names].map((name) => name.text)).size >= Math.min(3, long.length) ? names : new Set();
}

/** Rows from codes that hold the row and the number together, such as C12. */
export function runsFromCodes(texts: PlanText[]): Run[] {
  const rows = new Map<string, PlanText[]>();
  for (const text of texts) {
    const code = CODE.exec(text.text);
    if (code) rows.set(code[1], [...(rows.get(code[1]) ?? []), { ...text, text: String(Number(code[2])) }]);
  }
  const all = [...rows.values()].flat();
  if (all.length < MIN_SEATS) return [];
  const gap = median(all.flatMap((seat) => {
    const near = all.filter((other) => other !== seat && Math.abs(Number(other.text) - Number(seat.text)) === 1).map((other) => distance(seat, other));
    return near.length > 0 ? [Math.min(...near)] : [];
  }));
  return [...rows].flatMap(([row, seats]) => {
    const links: Link[] = [];
    seats.forEach((a, i) => seats.forEach((b, j) => {
      const step = Number(b.text) - Number(a.text);
      if ((step === 1 || step === 2) && distance(a, b) <= gap * 1.8) links.push({ a: i, b: j, cost: distance(a, b), step });
    }));
    return joinIntoRuns(seats, links, true).map((run) => ({ row, seats: run.map((i) => ({ x: seats[i].x, y: seats[i].y, number: Number(seats[i].text) })) }));
  });
}

/** Rows from seats that are only drawn: the nearest shapes on a gently bending line belong together. */
export function runsFromShapes(shapes: PlanShape[], stage: { x: number; y: number } | null): Run[] {
  if (shapes.length < MIN_SEATS) return [];
  const size = median(shapes.map((shape) => shape.size));
  const places = shapes.map((shape, index) => ({ ...shape, index }));
  const grid = new Grid(places, Math.max(size * 2, 1));
  const gap = median(places.flatMap((place) => {
    const near = grid.near(place.x, place.y, size * 5).filter((other) => other !== place).map((other) => distance(place, other));
    return near.length > 0 ? [Math.min(...near)] : [];
  }));
  if (!gap) return [];
  const links: Link[] = [];
  for (const place of places) {
    for (const other of grid.near(place.x, place.y, gap * 1.6)) {
      if (other.index <= place.index) continue;
      // Rows run across the line of sight to the stage; with no stage known, across the page.
      const middle = { x: (place.x + other.x) / 2, y: (place.y + other.y) / 2 };
      const sight = stage ? { x: stage.x - middle.x, y: stage.y - middle.y } : { x: 0, y: 1 };
      const across = Math.abs(90 - turn(other.x - place.x, other.y - place.y, sight.x, sight.y)) / 90;
      links.push({ a: place.index, b: other.index, cost: distance(place, other) * (1 + across * 0.5), step: 1 });
    }
  }
  return joinIntoRuns(places, links, false).map((run) => ({ row: null, seats: run.map((i) => ({ x: places[i].x, y: places[i].y, number: null })) }));
}

/**
 * Rows from numbers read off a picture, where some are wrong and some are missing. Two numbers are in one row when they
 * are as many seats apart as they count: 7 and 9 with room for the 8 between them. What does not fit is left out.
 */
export function runsFromMarks(marks: Array<PlanShape & { number: number }>, stage: { x: number; y: number } | null): Run[] {
  if (marks.length < MIN_SEATS) return [];
  const places = marks.map((mark, index) => ({ ...mark, index }));
  const size = median(places.map((place) => place.size));
  const grid = new Grid(places, Math.max(size * 3, 1));
  const gap = median(places.flatMap((place) => {
    const near = grid.near(place.x, place.y, size * 8).filter((other) => Math.abs(other.number - place.number) === 1).map((other) => distance(place, other));
    return near.length > 0 ? [Math.min(...near)] : [];
  }));
  if (!gap) return [];
  const links: Link[] = [];
  for (const place of places) {
    for (const other of grid.near(place.x, place.y, gap * 3.4)) {
      const apart = distance(place, other) / gap;
      const seatsApart = Math.round(apart);
      const counted = other.number - place.number;
      if (seatsApart < 1 || Math.abs(apart - seatsApart) > 0.3 || (counted !== seatsApart && counted !== seatsApart * 2)) continue;
      const middle = { x: (place.x + other.x) / 2, y: (place.y + other.y) / 2 };
      const sight = stage ? { x: stage.x - middle.x, y: stage.y - middle.y } : null;
      const across = sight ? Math.abs(90 - turn(other.x - place.x, other.y - place.y, sight.x, sight.y)) / 90 : 0;
      links.push({ a: place.index, b: other.index, cost: distance(place, other) * (1 + across * 0.5), step: counted / seatsApart });
    }
  }
  return joinIntoRuns(places, links, true).filter((run) => run.length >= 3).map((run) => ({ row: null, seats: run.map((i) => ({ x: places[i].x, y: places[i].y, number: places[i].number })) }));
}

export function findStage(texts: PlanText[]): (PlanText & { screen: boolean }) | null {
  const found = texts.filter((text) => STAGE_WORD.test(text.text.trim())).sort((a, b) => b.size - a.size)[0];
  return found ? { ...found, screen: SCREEN_WORD.test(found.text) } : null;
}

const mean = (run: Run) => ({ x: run.seats.reduce((s, p) => s + p.x, 0) / run.seats.length, y: run.seats.reduce((s, p) => s + p.y, 0) / run.seats.length });

interface Placed extends Run { id: number; centre: { x: number; y: number }; named: boolean; block: number }

/** Where a row would go on past one of its ends. */
function endOf(run: Run, first: boolean, gap: number): { x: number; y: number; dx: number; dy: number; number: number | null } {
  const seats = first ? [...run.seats].reverse() : run.seats;
  const last = seats[seats.length - 1];
  const back = seats[Math.max(0, seats.length - 3)];
  const [dx, dy] = [last.x - back.x, last.y - back.y];
  const length = Math.hypot(dx, dy);
  if (length < gap * 0.2) return { x: last.x, y: last.y, dx: first ? -1 : 1, dy: 0, number: last.number };
  return { x: last.x, y: last.y, dx: dx / length, dy: dy / length, number: last.number };
}

/** The usual distance between two rows, measured straight across them. */
function rowGapOf(runs: Placed[], gap: number): number {
  const found: number[] = [];
  for (const run of runs) {
    const seat = run.seats[Math.floor(run.seats.length / 2)];
    let best = Infinity;
    for (const other of runs) {
      if (other === run || distance(other.centre, run.centre) > gap * 30) continue;
      for (const place of other.seats) best = Math.min(best, distance(place, seat));
    }
    if (best < gap * 6) found.push(best);
  }
  return median(found) || gap;
}

/** Gives each run the row name printed beside one of its ends. The surest pairs are made first. */
function nameRuns(runs: Placed[], texts: PlanText[], gap: number, rowGap: number, numeric: boolean, reach: number) {
  const labels = texts.flatMap((text) => {
    const match = ROW_NAME.exec(text.text.trim());
    if (match && !numeric) return [{ ...text, name: match[1].replace(/\s/g, "") }];
    return numeric && /^\d{1,2}$/.test(text.text) ? [{ ...text, name: String(Number(text.text)) }] : [];
  }).filter((label, _, all) => {
    // "P1" is a row's name where there are P2 and P3 too; alone it is a seat someone wrote about.
    const series = /^([A-Z]+)\d+$/.exec(label.name);
    return !series || new Set(all.flatMap((other) => (new RegExp(`^${series[1]}\\d+$`).test(other.name) ? [other.name] : []))).size >= 3;
  });
  const pairs: Array<{ cost: number; run: Placed; name: string; label: number; first: boolean }> = [];
  for (const run of runs) {
    if (run.row) continue;
    for (const first of [true, false]) {
      const end = endOf(run, first, gap);
      labels.forEach((label, index) => {
        const [dx, dy] = [label.x - end.x, label.y - end.y];
        const along = dx * end.dx + dy * end.dy;
        const beside = Math.abs(dx * end.dy - dy * end.dx);
        if (along < gap * 0.4 || along > gap * reach || beside > rowGap * 0.75 + along * 0.2) return;
        pairs.push({ cost: along + beside * 3, run, name: label.name, label: index, first });
      });
    }
  }
  pairs.sort((a, b) => a.cost - b.cost);
  const uses = new Map<number, number>();
  const votes = new Map<Placed, Map<string, number>>();
  const done = new Set<string>();
  for (const pair of pairs) {
    const end = `${pair.run.id}:${pair.first}`;
    // One label stands between two blocks at most, and names one row of each.
    if (done.has(end) || (uses.get(pair.label) ?? 0) >= 2) continue;
    done.add(end);
    uses.set(pair.label, (uses.get(pair.label) ?? 0) + 1);
    const own = votes.get(pair.run) ?? new Map<string, number>();
    own.set(pair.name, (own.get(pair.name) ?? 0) + 1 / (gap + pair.cost));
    votes.set(pair.run, own);
  }
  const surety = new Map<Placed, number>();
  votes.forEach((own, run) => {
    const [name, vote] = [...own].sort((a, b) => b[1] - a[1])[0];
    run.row = name;
    run.named = true;
    surety.set(run, vote);
  });
  // Two rows right behind each other cannot have one name: where the label of one could not be read, its neighbour's was
  // taken. The surer one keeps it.
  for (const run of runs) {
    for (const other of runs) {
      if (run === other || !run.row || run.row !== other.row || !surety.has(run) || !surety.has(other) || !behind(run, other, rowGap)) continue;
      const loser = surety.get(run)! < surety.get(other)! ? run : other;
      loser.row = null;
      loser.named = false;
    }
  }
}

/** The other run lies next to this one across the rows, not beyond its end. */
function behind(run: Placed, other: Placed, rowGap: number): boolean {
  const near = run.seats.filter((seat) => other.seats.some((there) => distance(seat, there) < rowGap * 1.7)).length;
  return near >= Math.min(run.seats.length, other.seats.length) * 0.5;
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** A row between C and E whose own name was not found is D. */
function nameBetween(runs: Placed[], rowGap: number) {
  for (const run of runs) {
    if (run.row) continue;
    const next = runs.filter((other) => other.row && other.named && behind(run, other, rowGap));
    for (const a of next) for (const b of next) {
      if (run.row || !a.row || !b.row) continue;
      const [p, q] = [a.row, b.row];
      let between: string | null = null;
      if (/^\d+$/.test(p) && /^\d+$/.test(q) && Number(q) - Number(p) === 2) between = String(Number(p) + 1);
      else if (p.length === 1 && q.length === 1 && LETTERS.includes(p) && LETTERS.includes(q)) {
        const inside = [...LETTERS.slice(LETTERS.indexOf(p) + 1, LETTERS.indexOf(q))];
        // Many halls leave out I and O.
        const likely = inside.length > 1 ? inside.filter((letter) => letter !== "I" && letter !== "O") : inside;
        if (likely.length === 1) between = likely[0];
      }
      if (between && !next.some((other) => other.row === between)) run.row = between;
    }
  }
}

/** Runs that go on counting where the other stops, across an aisle, and so may be one row. The likeliest come first. */
function acrossAisles(runs: Placed[], gap: number, rowGap: number): Array<[Placed, Placed]> {
  const reach = gap * 7;
  const pairs: Array<{ cost: number; pair: [Placed, Placed] }> = [];
  for (const run of runs) {
    if (run.seats[0].number === null) continue;
    for (const other of runs) {
      if (other === run) continue;
      let best = Infinity;
      for (const first of [true, false]) {
        const from = endOf(run, first, gap);
        const mine = run.seats[first ? 0 : run.seats.length - 1];
        for (const there of [other.seats[0], other.seats[other.seats.length - 1]]) {
          if (Math.abs((mine.number ?? 0) - (there.number ?? 0)) > 2 || distance(mine, there) > reach) continue;
          const beside = Math.abs((there.x - from.x) * from.dy - (there.y - from.y) * from.dx);
          if (beside < rowGap * 1.2) best = Math.min(best, distance(mine, there) + beside * 2);
        }
      }
      if (best < Infinity && !behind(run, other, rowGap)) pairs.push({ cost: best, pair: [run, other] });
    }
  }
  return pairs.sort((a, b) => a.cost - b.cost).map(({ pair }) => pair);
}

/** One lies behind the other and both hold the same number, which no single row does. */
const twoRows = (a: Placed, b: Placed, rowGap: number) => a.seats.some((seat) => seat.number !== null && b.seats.some((other) => other.number === seat.number)) && behind(a, b, rowGap);

/** A run without a name that goes on where a named one stops is the same row. */
function nameAcrossAisles(runs: Placed[], pairs: Array<[Placed, Placed]>, rowGap: number) {
  // The row in front of a named one, or behind it, whose own name is not printed, is not that row.
  const own = new Set<Placed>();
  for (;;) {
    const next = pairs.find(([run, other]) => !run.row && other.row && !own.has(run));
    if (!next) return;
    const [run, other] = next;
    if (runs.some((same) => same !== run && same.row === other.row && twoRows(run, same, rowGap))) own.add(run);
    else { run.row = other.row; run.named = other.named; }
  }
}

/** Runs without a name that are one row, put together. */
function sameLines(nameless: Placed[], pairs: Array<[Placed, Placed]>, gap: number, rowGap: number): Placed[][] {
  const lines = new Map(nameless.map((run) => [run, [run]]));
  const join = (a: Placed, b: Placed) => {
    const [p, q] = [lines.get(a)!, lines.get(b)!];
    if (p === q || p.some((run) => q.some((other) => twoRows(run, other, rowGap)))) return;
    p.push(...q);
    q.forEach((run) => lines.set(run, p));
  };
  for (const [a, b] of pairs) if (lines.has(a) && lines.has(b)) join(a, b);
  const placed: Placed[] = [];
  for (const run of nameless) {
    const before = placed.find((other) => inLine(other, run, gap, rowGap));
    // Seats that are only drawn hold no number to tell two rows apart, so a run joins one line and never ties two together.
    if (before && (run.seats[0].number !== null || lines.get(run)!.length === 1)) join(before, run);
    placed.push(run);
  }
  return [...new Set(lines.values())];
}

/** Runs that lie behind each other are one block of the hall. */
function markBlocks(runs: Placed[], rowGap: number) {
  let next = 0;
  for (const run of runs) run.block = -1;
  for (const run of runs) {
    if (run.block >= 0) continue;
    const queue = [run];
    run.block = next;
    while (queue.length > 0) {
      const at = queue.pop()!;
      const [a, b] = [at.seats[0], at.seats[at.seats.length - 1]];
      for (const other of runs) {
        if (other.block >= 0) continue;
        const [c, d] = [other.seats[0], other.seats[other.seats.length - 1]];
        if (at.seats.length > 1 && other.seats.length > 1) {
          const angle = turn(b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y);
          if (Math.min(angle, 180 - angle) > 30) continue;
        }
        const close = at.seats.some((seat) => other.seats.some((there) => distance(seat, there) < rowGap * 1.7));
        if (close) { other.block = next; queue.push(other); }
      }
    }
    next += 1;
  }
}

/** A, B … Z, AA, AB … without I and O, which are easily read as numbers. */
export function rowNameAt(index: number): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  return index < letters.length ? letters[index] : letters[Math.floor(index / letters.length) - 1] + letters[index % letters.length];
}

const capital = (text: string) => text.toLowerCase().replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());

/** The words for a part of the hall printed nearest to it. */
function sectionTitle(runs: Placed[], texts: PlanText[], taken: Set<string>, smallest: number): string | null {
  const seats = runs.flatMap((run) => run.seats);
  const box = { minX: Math.min(...seats.map((s) => s.x)), maxX: Math.max(...seats.map((s) => s.x)), minY: Math.min(...seats.map((s) => s.y)), maxY: Math.max(...seats.map((s) => s.y)) };
  const middle = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
  const reach = Math.hypot(box.maxX - box.minX, box.maxY - box.minY) * 0.75;
  const found = texts
    .filter((text) => text.size >= smallest && SECTION_WORD.test(text.text) && !NO_SECTION.test(text.text) && text.text.length <= 60 && distance(text, middle) < reach)
    // Only the words that name a part of a hall: "Amey Theatre - Circle" is the Circle.
    .map((text) => ({ name: capital((text.text.match(TITLE_WORDS) ?? []).join(" ")).slice(0, 40), away: distance(text, middle) - text.size * 6 }))
    .filter((text) => text.name && !taken.has(text.name))
    .sort((a, b) => a.away - b.away)[0];
  return found?.name ?? null;
}

/**
 * Turns runs of seats into the rows of a hall: joins runs across aisles, finds the row names beside them, tells the parts
 * of the hall apart and finds the stage. Nothing here is final; the organizer checks and corrects it before a seat is made.
 */
export function buildPlan(found: Run[], texts: PlanText[], frame: { width: number; height: number }, options: { rowNumbers?: boolean; labelReach?: number; letterSize?: number } = {}): FoundPlan | null {
  const links = found.flatMap((run) => run.seats.slice(1).map((seat, i) => distance(seat, run.seats[i])));
  const gap = median(links);
  if (!gap) return null;
  let leftOver = 0;
  const runs: Placed[] = [];
  const lonely: Placed[] = [];
  for (const run of found) {
    const placed: Placed = { ...run, id: runs.length + lonely.length, centre: mean(run), named: run.row !== null, block: -1 };
    if (run.seats.length > 1 || run.row) runs.push(placed);
    else lonely.push(placed);
  }
  if (runs.length === 0) return null;
  const rowGap = rowGapOf(runs, gap);
  // A seat all by itself (the end of a row past an aisle) stays when a row beside it goes on with its number.
  const rowsOnly = [...runs];
  for (const run of lonely) {
    const own = run.seats[0].number;
    if (rowsOnly.some((other) => other.seats.some((seat) => distance(seat, run.centre) < Math.max(gap, rowGap) * 2.2 && (own === null || Math.abs((seat.number ?? 0) - own) <= 2)))) runs.push(run);
    else leftOver += 1;
  }

  nameRuns(runs, texts, gap, rowGap, options.rowNumbers ?? false, options.labelReach ?? 5);
  const pairs = acrossAisles(runs, gap, rowGap);
  nameAcrossAisles(runs, pairs, rowGap);
  nameBetween(runs, rowGap);
  nameAcrossAisles(runs, pairs, rowGap);
  markBlocks(runs, rowGap);

  const seats = runs.flatMap((run) => run.seats);
  const box = { minX: Math.min(...seats.map((s) => s.x)), maxX: Math.max(...seats.map((s) => s.x)), minY: Math.min(...seats.map((s) => s.y)), maxY: Math.max(...seats.map((s) => s.y)) };
  const stage = placeStage(findStage(texts), runs, box, gap, rowGap);

  // Rows without a name are named by their distance to the stage, row by row, after the names already in use.
  const nameless = runs.filter((run) => !run.row).sort((a, b) => distance(a.centre, stage) - distance(b.centre, stage));
  if (nameless.length > 0) {
    const used = new Set(runs.flatMap((run) => (run.row ? [run.row] : [])));
    let index = 0;
    for (const line of sameLines(nameless, pairs, gap, rowGap)) {
      while (used.has(rowNameAt(index))) index += 1;
      const name = rowNameAt(index);
      used.add(name);
      for (const run of line) run.row = name;
    }
  }

  const sections = splitSections(runs, (run) => distance(run.centre, stage), rowGap * 2);
  const rows: FoundRow[] = [];
  const taken = new Set<string>();
  const smallest = options.letterSize ?? 0;
  sections.forEach((members, index) => {
    const title = sectionTitle(members, texts, taken, smallest) ?? (sections.length === 1 ? "Main hall" : `Part ${index + 1}`);
    taken.add(title);
    const byRow = new Map<string, Placed[]>();
    for (const run of members) byRow.set(run.row!, [...(byRow.get(run.row!) ?? []), run]);
    const ordered = [...byRow].map(([row, parts]) => ({ row, parts, away: Math.min(...parts.map((part) => distance(part.centre, stage))) })).sort((a, b) => a.away - b.away);
    for (const { row, parts } of ordered) rows.push(toRow(`${index}:${row}`, title, row, parts, stage));
  });
  return { width: frame.width, height: frame.height, rows, stage, seatGap: gap, rowGap, leftOver };
}

function inLine(a: Placed, b: Placed, gap: number, rowGap: number): boolean {
  if (a.seats[0].number !== null && !a.seats.some((seat) => b.seats.some((other) => Math.abs((seat.number ?? 0) - (other.number ?? 0)) <= 2))) return false;
  for (const first of [true, false]) {
    const end = endOf(a, first, gap);
    for (const seat of [b.seats[0], b.seats[b.seats.length - 1]]) {
      const [dx, dy] = [seat.x - end.x, seat.y - end.y];
      const along = dx * end.dx + dy * end.dy;
      if (along > 0 && along < gap * 7 && Math.abs(dx * end.dy - dy * end.dx) < rowGap * 0.5) return true;
    }
  }
  return false;
}

/**
 * Blocks that share row names are one part of the hall (its left, middle and right), unless a seat would then exist
 * twice. Blocks with other row names are a part of their own.
 */
function splitSections(runs: Placed[], away: (run: Placed) => number, near: number): Placed[][] {
  const blocks = new Map<number, Placed[]>();
  for (const run of runs) blocks.set(run.block, [...(blocks.get(run.block) ?? []), run]);
  const sections: Array<{ runs: Placed[]; rows: Set<string>; seats: Set<string> }> = [];
  const seatKeys = (members: Placed[]) => members.flatMap((run) => run.seats.map((seat) => `${run.row}|${seat.number}`));
  const known = runs[0]?.seats[0]?.number !== null;
  for (const members of [...blocks.values()].sort((a, b) => b.reduce((s, r) => s + r.seats.length, 0) - a.reduce((s, r) => s + r.seats.length, 0))) {
    const keys = known ? seatKeys(members) : [];
    const rows = new Set(members.map((run) => run.row!));
    const clashes = (seats: Set<string>) => keys.filter((key) => seats.has(key)).length > Math.max(1, keys.length * 0.02);
    // Without numbers a clash cannot be seen; rows of one name then have to lie equally far from the stage.
    const besides = (others: Placed[]) => known || members.some((run) => others.some((other) => other.row === run.row && Math.abs(away(run) - away(other)) < near));
    const home = sections.find((section) => [...rows].some((row) => section.rows.has(row)) && !clashes(section.seats) && besides(section.runs));
    if (home) {
      home.runs.push(...members);
      rows.forEach((row) => home.rows.add(row));
      keys.forEach((key) => home.seats.add(key));
    } else sections.push({ runs: [...members], rows, seats: new Set(keys) });
  }
  return sections.map((section) => section.runs);
}

function placeStage(word: (PlanText & { screen: boolean }) | null, runs: Placed[], box: { minX: number; maxX: number; minY: number; maxY: number }, gap: number, rowGap: number): FoundStage {
  const width = Math.max((box.maxX - box.minX) * 0.35, gap * 6);
  const height = Math.max(rowGap * 1.6, gap * 1.6);
  if (word) {
    // The stage may be as large as the free space around its word lets it be, but never lie over a seat.
    let free = Infinity;
    for (const run of runs) for (const seat of run.seats) free = Math.min(free, Math.max(Math.abs(seat.x - word.x) - width / 2, Math.abs(seat.y - word.y)));
    return { x: word.x, y: word.y, width, height: Math.max(gap, Math.min(height, free * 1.6)), found: true, label: word.screen ? "Screen" : "Stage" };
  }
  // Nothing says where the stage is: in front of the row named first (A or 1), else above the hall.
  const first = runs.filter((run) => run.named && /^(A|AA|1)$/.test(run.row ?? ""));
  const from = first.length > 0 ? first.reduce((sum, run) => sum + run.centre.y, 0) / first.length : box.minY;
  const below = from > (box.minY + box.maxY) / 2;
  return { x: (box.minX + box.maxX) / 2, y: below ? box.maxY + rowGap * 2 + height / 2 : box.minY - rowGap * 2 - height / 2, width, height, found: false, label: "Stage" };
}

function toRow(id: string, section: string, row: string, parts: Placed[], stage: FoundStage): FoundRow {
  // Left to right as one looks from the stage's far side: by the angle around the stage.
  const forward = Math.atan2(parts.reduce((s, p) => s + p.centre.y, 0) / parts.length - stage.y, parts.reduce((s, p) => s + p.centre.x, 0) / parts.length - stage.x);
  const angle = (place: { x: number; y: number }) => {
    let a = Math.atan2(place.y - stage.y, place.x - stage.x) - forward;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    // Seen from the seats, towards the stage, a growing angle goes to the left.
    return a;
  };
  const numbered = parts.every((part) => part.seats.every((seat) => seat.number !== null));
  const ordered = [...parts].sort((a, b) => angle(a.centre) - angle(b.centre)).map((part) => {
    const seats = part.seats;
    return angle(seats[0]) <= angle(seats[seats.length - 1]) ? seats : [...seats].reverse();
  });
  let count = 0;
  const list: FoundSeat[][] = ordered.map((seats) => seats.map((seat) => {
    count += 1;
    const number = String(seat.number ?? count);
    return { number, x: seat.x, y: seat.y };
  }));
  return { id, section, row, named: parts.some((part) => part.named), numbered, parts: list };
}

/** Share of the seats that sit in real rows. A table or a legend has numbers too, but they do not count on beside each other. */
const inRows = (runs: Run[]) => {
  const all = runs.reduce((sum, run) => sum + run.seats.length, 0);
  return all === 0 ? 0 : runs.reduce((sum, run) => sum + (run.seats.length >= 3 ? run.seats.length : 0), 0) / all;
};

/** Reads a hall from the lettering of a plan. Null when the lettering holds no rows of seats. */
export function planFromTexts(raw: PlanText[], frame: { width: number; height: number }): FoundPlan | null {
  const texts = withoutDoubles(raw);
  const numbers = texts.filter((text) => NUMBER.test(text.text)).length;
  const codes = texts.filter((text) => CODE.test(text.text)).length;
  if (codes >= MIN_SEATS && codes > numbers) {
    const runs = runsFromCodes(texts);
    return inRows(runs) < 0.6 ? null : buildPlan(runs, texts.filter((text) => !CODE.test(text.text)), frame);
  }
  let runs = runsFromNumbers(texts);
  const letterSize = median(texts.filter((text) => NUMBER.test(text.text)).map((text) => text.size)) * 0.95;
  const names = numericRowNames(texts, runs);
  if (names.size > 0) runs = runsFromNumbers(texts.filter((text) => !names.has(text)));
  if (inRows(runs) < 0.6) return null;
  const words = texts.filter((text) => names.has(text) || !NUMBER.test(text.text));
  return buildPlan(runs, words, frame, { rowNumbers: names.size > 0, letterSize });
}
