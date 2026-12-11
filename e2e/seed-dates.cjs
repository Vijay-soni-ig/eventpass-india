/**
 * The e2e fixtures were written with fixed dates (Dec 2026 - Jan 2027). Once the real date passed them, events the
 * tests expect to be upcoming had ended and the suite failed for every pull request. `at()` moves every fixture date
 * forward by the same amount, so the earliest one is always a week away and the gaps between them stay as written.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
// The earliest date the fixtures use.
const ANCHOR_MS = Date.UTC(2026, 11, 10);
const now = new Date();
const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
const SHIFT_MS = Math.max(0, todayMs + 7 * DAY_MS - ANCHOR_MS);

/** A fixture date (written as an ISO string), moved so it is still in the future. */
function at(iso) {
  return new Date(new Date(iso).getTime() + SHIFT_MS);
}

module.exports = { at };
