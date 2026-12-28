import { describe, expect, it } from "vitest";
import { groupUnits, type GroupSeat } from "./useSeatGroups";

const seat = (id: string, over: Partial<GroupSeat> = {}): GroupSeat => ({ id, section: "Stalls", row: "A", number: id, accessible: false, companionOf: null, limitedView: false, ticketTypeName: "Stalls", price: 100, currency: "INR", state: "free", mine: false, name: null, ...over });
const ids = (seats: GroupSeat[]) => groupUnits(seats).map((unit) => unit.map((one) => one.id));

describe("groupUnits", () => {
  it("offers every seat on its own", () => expect(ids([seat("1"), seat("2")])).toEqual([["1"], ["2"]]));
  it("keeps a companion seat with its wheelchair seat", () => expect(ids([seat("1"), seat("2", { companionOf: "3" }), seat("3", { accessible: true })])).toEqual([["1"], ["3", "2"]]));
  it("shows the pair apart once only one of them is taken", () => expect(ids([seat("3", { accessible: true, state: "taken" }), seat("2", { companionOf: "3" })])).toEqual([["3"], ["2"]]));
  it("shows a companion seat whose wheelchair seat is not in the group", () => expect(ids([seat("2", { companionOf: "9" })])).toEqual([["2"]]));
});
