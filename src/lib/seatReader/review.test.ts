import { describe, expect, it } from "vitest";
import { changeEnds, countFrom, dropRows, moveRows, numbersOf, renameRow, renameSection, repairRows, rowProblems, seatImport, seatsToCreate, sectionsOf, thingsToCheck } from "./review";
import { seatsIn, type FoundPlan, type FoundRow } from "./types";

const row = (id: string, name: string, y: number, parts: number[][] = [[1, 2, 3], [4, 5]], more: Partial<FoundRow> = {}): FoundRow => {
  let x = 100;
  return { id, section: "Stalls", row: name, named: true, numbered: true, parts: parts.map((part) => { x += 30; return part.map((number) => ({ number: String(number), x: (x += 20), y })); }), ...more };
};
const plan = (rows: FoundRow[], more: Partial<FoundPlan> = {}): FoundPlan => ({
  width: 1000, height: 800, rows, seatGap: 20, rowGap: 25, leftOver: 0, stage: { x: 200, y: 50, width: 120, height: 30, found: true, label: "Stage" }, ...more,
});
const only = (...ids: string[]) => new Set(ids);
const names = (rows: FoundRow[], id: string) => rows.find((candidate) => candidate.id === id)!.parts.flat().map((seat) => seat.number);

describe("correcting what was read", () => {
  const rows = [row("1", "A", 100), row("2", "B", 125)];

  it("renames, moves and leaves out", () => {
    expect(sectionsOf(renameSection(rows, "Stalls", "Circle"))).toEqual(["Circle"]);
    expect(renameRow([row("1", "A", 100, undefined, { named: false })], "1", "AA")[0]).toMatchObject({ row: "AA", named: true });
    expect(sectionsOf(moveRows(rows, only("2"), "Premium"))).toEqual(["Stalls", "Premium"]);
    expect(dropRows(rows, only("1")).map((left) => left.id)).toEqual(["2"]);
  });

  it("counts from either side, however the row was kept", () => {
    expect(names(countFrom(rows, only("1"), "right"), "1")).toEqual(["5", "4", "3", "2", "1"]);
    const backwards = [{ ...rows[0], parts: [...rows[0].parts].reverse().map((part) => [...part].reverse()) }];
    expect(names(countFrom(backwards, only("1"), "left"), "1")).toEqual(["5", "4", "3", "2", "1"]);
    expect(numbersOf(countFrom(backwards, only("1"), "left")[0])).toBe("1 to 3, 4 to 5");
  });

  it("adds and takes seats at the ends", () => {
    const longer = changeEnds(rows, only("1"), "right", "add", 20);
    expect(names(longer, "1")).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(longer[0].parts[1][2].x - longer[0].parts[1][1].x).toBe(20);
    // There is no seat 0, so the new one gets the next number that is free.
    expect(names(changeEnds(rows, only("1"), "left", "add", 20), "1")).toEqual(["6", "1", "2", "3", "4", "5"]);
    expect(names(changeEnds(rows, only("1"), "left", "take", 20), "1")).toEqual(["2", "3", "4", "5"]);
    const single = [row("1", "A", 100, [[1]])];
    expect(seatsIn(changeEnds(single, only("1"), "left", "take", 20)[0])).toBe(1);
  });

  it("says what would be refused, and can put it right", () => {
    const wrong = [row("1", "A", 100), row("2", "A", 125), row("3", "", 150), row("4", "C", 175, [[1, 1, 2]]), row("5", "LONGNAMEX", 200)];
    expect(rowProblems(wrong).map((problem) => problem.rowId)).toEqual(["2", "3", "4", "5"]);
    const right = repairRows(wrong, () => true);
    expect(rowProblems(right)).toEqual([]);
    expect(right.map((fixed) => fixed.row)).toEqual(["A", "A-2", "R", "C", "LONGNAME"]);
    expect(names(right, "4")).toEqual(["1", "2", "3"]);
    // The left and right half of a row may share a name.
    expect(rowProblems([row("1", "A", 100, [[1, 2]]), row("2", "A", 100, [[3, 4]])])).toEqual([]);
  });

  it("tells what the plan did not say", () => {
    const sure = { fromPicture: false, coarse: false };
    expect(thingsToCheck(plan(rows), sure)).toEqual([]);
    const unsure = plan([row("1", "A", 100, undefined, { named: false, numbered: false })], { leftOver: 9, stage: { ...plan([]).stage, found: false } });
    expect(thingsToCheck(unsure, { fromPicture: true, coarse: true })).toHaveLength(6);
    expect(thingsToCheck(unsure, sure).join(" ")).toContain("1 row had no name we could read. We named it by its place; check it below.");
  });
});

describe("onto the hall map", () => {
  const rows = [row("1", "A", 100), row("2", "B", 125), row("3", "A", 300, [[1, 2]], { section: "Circle " })];
  const type = (section: string) => (section === "Stalls" ? "stalls" : section === "Circle " ? "circle" : null);

  it("uses the map's own spacing, skips a place at an aisle and brings the stage", () => {
    const body = seatImport(plan(rows), rows, type, null);
    expect(body.groups.map((group) => [group.section, group.ticketTypeId, group.rows.length])).toEqual([["Stalls", "stalls", 2], ["Circle", "circle", 1]]);
    const seats = body.groups[0].rows[0].seats;
    expect(seats.map((seat) => [seat[0], seat[1]])).toEqual([["1", 0], ["2", 1], ["3", 2], ["4", 4], ["5", 5]]);
    expect(seats[1][2] - seats[0][2]).toBeCloseTo(36);
    expect(body.plan).toEqual({ x: 0, y: 0, width: 1800 });
    // The middle of the stage stays where the plan has it.
    expect(body.stage!.stageX + body.stage!.stageWidth / 2).toBeCloseTo(360);
    expect(body.stage!.stageY + body.stage!.stageHeight / 2).toBeCloseTo(90);
  });

  it("goes behind the seats that are there, away from the stage, and leaves the stage alone", () => {
    const hall = { minX: 0, maxX: 1000, minY: 500, maxY: 2000 };
    const ys = (stageBelow: boolean) => {
      const body = seatImport(plan(rows), rows, type, { ...hall, stageBelow });
      expect(body.stage).toBeUndefined();
      const seats = body.groups.flatMap((group) => group.rows.flatMap((each) => each.seats));
      const xs = seats.map((seat) => seat[2]);
      expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(500, 0);
      return seats.map((seat) => seat[3]);
    };
    expect(Math.min(...ys(false))).toBeCloseTo(2090);
    expect(Math.max(...ys(true))).toBeCloseTo(410);
  });

  it("joins two halves of a row, with an aisle between them", () => {
    const halves = [row("1", "A", 100, [[1, 2]]), row("2", "A", 100, [[3, 4]])];
    const [group] = seatImport(plan(halves), halves, type, null).groups;
    expect(group.rows).toHaveLength(1);
    expect(group.rows[0].seats.map((seat) => seat[1])).toEqual([0, 1, 3, 4]);
  });

  it("leaves out sections without a ticket type and stays inside the map", () => {
    expect(seatImport(plan(rows), rows, (section) => (section === "Stalls" ? "stalls" : null), null).groups).toHaveLength(1);
    expect(seatsToCreate(rows, () => null)).toBe(0);
    const tiny = seatImport(plan(rows, { seatGap: 0.5, rowGap: 0.6 }), rows, type, null);
    expect(tiny.plan.width).toBeLessThanOrEqual(9000);
  });
});
