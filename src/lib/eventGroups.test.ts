import { describe, expect, it } from "vitest";
import { groupByDay, startTimeLabel } from "./eventGroups";

const now = new Date(2027, 0, 5, 12);
const on = (day: string | null, n = 1) => Array.from({ length: n }, (_, i) => ({ id: `${day}-${i}`, startDate: day && `${day}T00:00:00.000Z` }));
const shape = (list: ReturnType<typeof on>) => groupByDay(list, now).map((g) => [g.title, g.events.length, g.day]);

describe("groupByDay", () => {
  it("gives a busy day its own heading and lets quiet days share one", () => {
    expect(shape([...on("2027-01-05"), ...on("2027-01-07"), ...on("2027-01-09", 4), ...on("2027-01-10", 2)])).toEqual([
      ["5 to 7 January", 2, null],
      ["Saturday, 9 January", 4, "2027-01-09"],
      ["Sunday, 10 January", 2, "2027-01-10"],
    ]);
  });
  it("closes a shared heading at the month's end only when it holds enough", () => {
    expect(shape([...on("2027-01-28"), ...on("2027-02-03")])).toEqual([["28 January to 3 February", 2, null]]);
    expect(shape([...on("2027-01-11", 2), ...on("2027-01-12", 2), ...on("2027-01-20"), ...on("2027-02-03")])).toEqual([
      ["11 to 20 January", 5, null],
      ["Wednesday, 3 February", 1, "2027-02-03"],
    ]);
  });
  it("puts events already running first and undated ones last, and names another year", () => {
    expect(shape([...on("2027-01-02"), ...on("2028-03-01"), ...on(null)])).toEqual([
      ["On now", 1, null],
      ["Wednesday, 1 March 2028", 1, "2028-03-01"],
      ["Date to be announced", 1, null],
    ]);
  });
});

it("startTimeLabel reads 24-hour times", () => {
  expect([startTimeLabel("10:00"), startTimeLabel("00:30"), startTimeLabel("18:05"), startTimeLabel(null)]).toEqual(["10:00 am", "12:30 am", "6:05 pm", null]);
});
