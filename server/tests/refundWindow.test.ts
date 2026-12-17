import assert from "node:assert/strict";
import { test } from "node:test";
import { eventStartInstant, refundWindowClosedMessage, refundWindowOf } from "../src/lib/refundWindow";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

test("a start time is read in the event's own timezone", () => {
  assert.equal(eventStartInstant({ startDate: day("2027-03-01"), startTime: "10:00", timezone: "Asia/Kolkata" })?.toISOString(), "2027-03-01T04:30:00.000Z");
  assert.equal(eventStartInstant({ startDate: day("2027-03-01"), startTime: "10:00", timezone: "UTC" })?.toISOString(), "2027-03-01T10:00:00.000Z");
  // No start time: the start of the first day, the strict reading.
  assert.equal(eventStartInstant({ startDate: day("2027-03-01"), startTime: null, timezone: "Asia/Kolkata" })?.toISOString(), "2027-02-28T18:30:00.000Z");
  assert.equal(eventStartInstant({ startDate: null, startTime: null, timezone: "Asia/Kolkata" }), null);
  // An unknown timezone falls back to India time instead of throwing.
  assert.equal(eventStartInstant({ startDate: day("2027-03-01"), startTime: "10:00", timezone: "Not/AZone" })?.toISOString(), "2027-03-01T04:30:00.000Z");
});

test("a daylight-saving zone uses the offset in force on the event day", () => {
  assert.equal(eventStartInstant({ startDate: day("2027-07-01"), startTime: "09:00", timezone: "Europe/London" })?.toISOString(), "2027-07-01T08:00:00.000Z");
  assert.equal(eventStartInstant({ startDate: day("2027-12-01"), startTime: "09:00", timezone: "Europe/London" })?.toISOString(), "2027-12-01T09:00:00.000Z");
});

test("the window closes exactly N hours before the start", () => {
  const event = { startDate: day("2027-03-01"), startTime: "10:00", timezone: "Asia/Kolkata", refundCutoffHours: 48 };
  const closes = new Date("2027-02-27T04:30:00.000Z");
  const before = refundWindowOf(event, new Date(closes.getTime() - 1000));
  assert.equal(before.enforced, true);
  assert.equal(before.open, true);
  assert.equal(before.closesAt?.toISOString(), closes.toISOString());
  assert.equal(refundWindowOf(event, closes).open, false, "at the cutoff it is closed");
  assert.equal(refundWindowOf(event, new Date(closes.getTime() + 1000)).open, false);
});

test("no cutoff means no automatic rule; zero hours closes at the start", () => {
  const base = { startDate: day("2027-03-01"), startTime: "10:00", timezone: "Asia/Kolkata" };
  assert.deepEqual(refundWindowOf({ ...base, refundCutoffHours: null }), { enforced: false, closesAt: null, open: true });
  const zero = refundWindowOf({ ...base, refundCutoffHours: 0 }, new Date("2027-03-01T04:29:00.000Z"));
  assert.equal(zero.enforced, true);
  assert.equal(zero.open, true);
  assert.equal(refundWindowOf({ ...base, refundCutoffHours: 0 }, new Date("2027-03-01T04:31:00.000Z")).open, false);
  // A cutoff on an event with no date can't be computed, so it never blocks.
  assert.equal(refundWindowOf({ startDate: null, startTime: null, timezone: null, refundCutoffHours: 48 }).open, true);
});

test("the message names when the window closed", () => {
  const message = refundWindowClosedMessage(new Date("2027-02-27T04:30:00.000Z"), "Asia/Kolkata");
  assert.match(message, /closed on 27 Feb 2027/);
});
