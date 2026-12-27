import { describe, expect, it } from "vitest";
import { DEFAULT_SEAT_LAYOUT, findSeatsTogether, mapBounds, obstacleNames, placeSeats, seatAriaLabel, type HallObstacle, type MapSeat, type SeatLayout } from "./seatMap";
import { buildSeatHall, describeSeatView, distanceToStage, EYE_ABOVE_FLOOR, heightOf, hiddenFrom, isLimited, lookFrom, lookPoint, newObstacle, photoForSeat, railBefore, type SeatHall } from "./seatView";

const layout = (more: Partial<SeatLayout> = {}): SeatLayout => ({ ...DEFAULT_SEAT_LAYOUT, ...more });
const block = (section: string, rows: string[], count: number, x: number, y: number, more: Partial<MapSeat> = {}): MapSeat[] =>
  rows.flatMap((row, r) => Array.from({ length: count }, (_, i): MapSeat => ({
    id: `${section}-${row}${i + 1}`, ticketTypeId: "t", section, row, number: String(i + 1), position: i,
    x: x + (i - (count - 1) / 2) * 36, y: y + r * 44, accessible: false, state: "available", ...more,
  })));
const hallOf = (seats: MapSeat[], at: SeatLayout) => buildSeatHall(placeSeats(seats, at), at)!;
const seatOf = (hall: SeatHall, id: string) => hall.seats.find((seat) => seat.id === id)!;

describe("the hall in metres", () => {
  it("has no view without seats", () => {
    expect(buildSeatHall([], layout())).toBeNull();
  });

  it("takes its size from the stage when that is measured, else from the usual seat", () => {
    const seats = block("Stalls", ["A", "B"], 5, 500, 200);
    const guessed = hallOf(seats, layout());
    expect(guessed.measured).toBe(false);
    expect(guessed.seatGap).toBeCloseTo(0.55);
    const measured = hallOf(seats, layout({ stageWidthMetres: 12 }));
    expect(measured.measured).toBe(true);
    expect(measured.stage.width).toBeCloseTo(12);
    expect(measured.scale).toBeCloseTo(0.04);
    // Stage edge at y 80, row A at y 200: 120 units.
    expect(distanceToStage(seatOf(measured, "Stalls-A3"), measured.stage)).toBeCloseTo(4.8);
  });

  it("raises each row behind the one before, whichever way the rows are named", () => {
    const at = layout({ sectionHeights: { Stalls: { floor: 0.5, step: 0.2 } } });
    const hall = hallOf(block("Stalls", ["C", "B", "A"], 3, 500, 200), at);
    expect(["C", "B", "A"].map((row) => seatOf(hall, `Stalls-${row}1`).floor)).toEqual([0.5, 0.7, 0.9]);
    expect(seatOf(hall, "Stalls-C1").rowIndex).toBe(1);
  });

  it("uses a usual height for a section nobody set, also for odd names", () => {
    expect(heightOf(layout(), "Upper balcony").floor).toBeGreaterThan(2);
    expect(heightOf(layout(), "Stalls").floor).toBe(0);
    expect(heightOf(layout(), "constructor")).toEqual({ floor: 0, step: 0.1 });
    expect(heightOf(layout({ sectionHeights: { Balcony: { floor: 6, step: 0.4 } } }), "Balcony").floor).toBe(6);
  });

  it("turns straight rows square to the front and looks at the stage from every side", () => {
    const front = hallOf(block("Stalls", ["A"], 5, 500, 300), layout());
    expect(seatOf(front, "Stalls-A1").yaw).toBeCloseTo(0);
    const middle = lookFrom(seatOf(front, "Stalls-A3"), front.stage);
    expect(middle.yaw).toBeCloseTo(0);
    // The leftmost seat turns right, which is a negative turn.
    expect(lookFrom(seatOf(front, "Stalls-A1"), front.stage).yaw).toBeLessThan(0);

    // Stage at the bottom of the plan: look down the map.
    const below = hallOf(block("Stalls", ["A"], 3, 500, 300), layout({ stageY: 700 }));
    expect(Math.abs(lookFrom(seatOf(below, "Stalls-A2"), below.stage).yaw)).toBeCloseTo(Math.PI);
    expect(below.stage.front).toEqual({ x: 0, z: 1 });
    // Stage on the left: look along -x.
    const left = hallOf(block("Stalls", ["A"], 3, 900, 50), layout({ stageX: 0, stageY: 0, stageWidth: 60, stageHeight: 100 }));
    expect(lookFrom(seatOf(left, "Stalls-A2"), left.stage).yaw).toBeCloseTo(Math.PI / 2);
  });

  it("looks down from a balcony and up from the front row", () => {
    const at = layout({ stageElevation: 1.2, sectionHeights: { Balcony: { floor: 6, step: 0.4 }, Stalls: { floor: 0, step: 0 } } });
    const hall = hallOf([...block("Stalls", ["A"], 3, 500, 200), ...block("Balcony", ["A"], 3, 500, 700)], at);
    expect(lookFrom(seatOf(hall, "Stalls-A2"), hall.stage).pitch).toBeGreaterThan(0);
    expect(lookFrom(seatOf(hall, "Balcony-A2"), hall.stage).pitch).toBeLessThan(0);
    const seat = seatOf(hall, "Balcony-A2");
    const { pitch } = lookFrom(seat, hall.stage);
    const reach = Math.hypot(seat.x, seat.z);
    expect(seat.floor + EYE_ABOVE_FLOOR + Math.tan(pitch) * reach).toBeCloseTo(lookPoint(hall.stage).y);
  });

  it("knows an audience all around the stage", () => {
    const at = layout({ stageX: 450, stageY: 450, stageWidth: 100, stageHeight: 100 });
    const round = hallOf([...block("South", ["A"], 5, 500, 700), ...block("North", ["A"], 5, 500, 300)], at);
    expect(round.stage.front).toBeNull();
    expect(describeSeatView(round, seatOf(round, "North-A1")).join(" ")).not.toMatch(/left|right|middle/);
  });

  it("keeps a row shared by two ticket types together", () => {
    const seats = block("Stalls", ["A", "B"], 6, 500, 200).map((seat) => ({ ...seat, ticketTypeId: Number(seat.number) > 3 ? "dear" : "cheap" }));
    expect(hallOf(seats, layout()).seats.every((seat) => seat.rowCount === 2)).toBe(true);
  });
});

describe("the view in words", () => {
  const seats = [...block("Stalls", ["A", "B", "C"], 21, 500, 200), ...block("Balcony", ["A"], 3, 500, 700)];

  it("tells row, side and height, and metres only for a measured stage", () => {
    const rough = hallOf(seats, layout());
    expect(describeSeatView(rough, seatOf(rough, "Stalls-B11"))).toEqual(["Row 2 of 3 in Stalls, counted from the stage.", "You sit in front of the middle of the stage, as you look at it."]);
    const hall = hallOf(seats, layout({ stageWidthMetres: 12, stageLabel: "Screen 1", sectionHeights: { Balcony: { floor: 4.5, step: 0.3 } } }));
    expect(describeSeatView(hall, seatOf(hall, "Balcony-A2"))).toEqual([
      "Row A is the only row of Balcony.", "You sit in front of the middle of the screen, as you look at it.", "About 25 m from the screen.", "About 4.5 m above the hall floor.",
    ]);
  });

  it("names the side as the visitor sees it, wherever the stage is drawn", () => {
    const top = hallOf(seats, layout());
    expect(describeSeatView(top, seatOf(top, "Stalls-A1"))[1]).toMatch(/to the left/);
    expect(describeSeatView(top, seatOf(top, "Stalls-A21"))[1]).toMatch(/to the right/);
    const bottom = hallOf(seats, layout({ stageY: 900 }));
    expect(describeSeatView(bottom, seatOf(bottom, "Stalls-A1"))[1]).toMatch(/to the right/);
  });
});

describe("limited view seats", () => {
  it("are told to a screen reader and picked last", () => {
    const seats = block("Stalls", ["A", "B"], 4, 500, 200).map((seat) => ({ ...seat, limitedView: seat.row === "A" }));
    expect(seatAriaLabel(seats[0], false)).toBe("Stalls, row A, seat 1, limited view, available");
    expect(findSeatsTogether(seats, 2).every((id) => id.startsWith("Stalls-B"))).toBe(true);
    const only = seats.map((seat) => ({ ...seat, state: seat.row === "B" ? ("taken" as const) : seat.state }));
    expect(findSeatsTogether(only, 2)).toHaveLength(2);
  });
});

describe("the seating plan under the seats", () => {
  it("belongs to the map the organizer sees", () => {
    const at = layout({ plan: { url: "/x.png", x: -100, y: -50, width: 1500, aspect: 1.5, opacity: 50 } });
    expect(mapBounds([], at)).toEqual({ minX: -100, minY: -50, maxX: 1400, maxY: 950 });
  });
});

describe("what stands in the way", () => {
  // The stage is in the middle at x 500; row A is 120 units (about 1.8 m) from its edge.
  const seats = block("Stalls", ["A", "B", "C", "D"], 21, 500, 300);
  const thing = (more: Partial<HallObstacle> = {}): HallObstacle => ({ id: "p", kind: "pillar", x: 500, y: 250, width: 33, depth: 33, turn: 0, bottom: 0, height: 6, ...more });
  const hidden = (obstacle: HallObstacle[], id: string) => {
    const hall = hallOf(seats, layout({ obstacles: obstacle }));
    return hiddenFrom(hall, seatOf(hall, id));
  };

  it("hides nothing in an empty hall", () => {
    expect(hidden([], "Stalls-B11")).toEqual({ share: 0, middle: false, kinds: [] });
  });

  it("hides the stage from the seats behind a pillar only", () => {
    expect(isLimited(hidden([thing()], "Stalls-B11"))).toBe(true);
    expect(hidden([thing()], "Stalls-B11").kinds).toEqual(["pillar"]);
    expect(isLimited(hidden([thing()], "Stalls-B1"))).toBe(false);
    // A pillar behind the seat is in nobody's way.
    expect(hidden([thing({ y: 600 })], "Stalls-B11").share).toBe(0);
  });

  it("minds the height: a low rail or a beam above the head hides nothing", () => {
    const wide = { width: 900, depth: 6 };
    expect(hidden([thing({ ...wide, kind: "wall", height: 3 })], "Stalls-B11").share).toBe(1);
    expect(hidden([thing({ ...wide, kind: "rail", height: 0.9 })], "Stalls-B11").share).toBe(0);
    expect(hidden([thing({ ...wide, kind: "wall", bottom: 4, height: 3 })], "Stalls-B11").share).toBe(0);
  });

  it("minds how a thing is turned", () => {
    const wall = thing({ kind: "wall", width: 260, depth: 6 });
    expect(hidden([wall], "Stalls-B11").share).toBeGreaterThan(0.5);
    expect(hidden([{ ...wall, turn: 90 }], "Stalls-B13").share).toBeLessThan(0.5);
  });

  it("is told in words", () => {
    const hall = hallOf(seats, layout({ obstacles: [thing()] }));
    expect(describeSeatView(hall, seatOf(hall, "Stalls-B11")).join(" ")).toMatch(/A pillar hides the (middle of the )?stage from here\./);
    expect(describeSeatView(hall, seatOf(hall, "Stalls-B1")).join(" ")).not.toContain("pillar");
  });

  it("puts a rail along the first row, at the height of its section", () => {
    const at = layout();
    const balcony = [...seats, ...block("Balcony", ["A", "B"], 20, 500, 700)];
    const hall = hallOf(balcony, at);
    const [rail, ...more] = railBefore("Balcony", hall, at, () => "r");
    expect(more).toEqual([]);
    expect(rail).toMatchObject({ kind: "rail", bottom: 4, height: 0.9 });
    expect(rail.x).toBeCloseTo(500, 0);
    expect(rail.y).toBeLessThan(700);
    expect(rail.y).toBeGreaterThan(600);
    expect(rail.width).toBeCloseTo(20 * 36, 0);
    expect(railBefore("Nowhere", hall, at, () => "r")).toEqual([]);
  });

  it("bends the rail with a bent row", () => {
    const at = layout();
    const bent = block("Balcony", ["A"], 21, 500, 700).map((seat) => ({ ...seat, y: 700 - ((seat.x! - 500) / 60) ** 2 * 5 }));
    const rails = railBefore("Balcony", hallOf(bent, at), at, () => "r");
    expect(rails.length).toBeGreaterThan(1);
    expect(rails[0].turn).not.toBe(rails[rails.length - 1].turn);
  });

  it("adds things beside each other and counts their names by kind", () => {
    const at = layout();
    const first = newObstacle("1", "pillar", hallOf(seats, at), at);
    const second = newObstacle("2", "wall", hallOf(seats, at), layout({ obstacles: [first] }));
    expect(second.x).toBeGreaterThan(first.x);
    expect([...obstacleNames([first, second, { ...first, id: "3" }]).values()]).toEqual(["Pillar 1", "Wall 1", "Pillar 2"]);
    expect(mapBounds([], layout({ obstacles: [{ ...first, y: 5000 }] })).maxY).toBeGreaterThan(5000);
  });
});

describe("the photo for a seat", () => {
  const hall = hallOf([...block("Stalls", ["A", "B", "C", "D"], 5, 500, 200), ...block("Balcony", ["A"], 5, 500, 700)], layout());
  const photo = (id: string, section: string, row: string | null) => ({ id, section, row, url: "/p.jpg", aspect: 1.5 });
  const pick = (photos: ReturnType<typeof photo>[], id: string) => photoForSeat(photos, hall, seatOf(hall, id));

  it("is from the own row, else the nearest row, else the section, and never from another section", () => {
    const photos = [photo("any", "Stalls", null), photo("a", "Stalls", "A"), photo("d", "Stalls", "D")];
    expect(pick(photos, "Stalls-D2")).toMatchObject({ photo: { id: "d" } });
    expect(pick(photos, "Stalls-B2")).toMatchObject({ photo: { id: "a" }, words: "A photo taken from row A in Stalls. You sit in row B." });
    expect(pick([photos[0]], "Stalls-B2")).toMatchObject({ photo: { id: "any" } });
    expect(pick(photos, "Balcony-A1")).toBeNull();
  });

  it("does not count a row that is gone", () => {
    expect(pick([photo("z", "Stalls", "Z")], "Stalls-A1")).toBeNull();
  });
});
