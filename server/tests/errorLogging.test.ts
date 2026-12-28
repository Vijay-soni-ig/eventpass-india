import test from "node:test";
import assert from "node:assert/strict";
import { buildErrorLog, loggedPath } from "../src/lib/errorLogging";

const context = {
  requestId: "req-123",
  method: "POST",
  path: "/api/payments/verify",
  status: 500,
  errorName: "Error",
  errorMessage: "upstream secret=do-not-log customer@example.com",
  stack: "Error: upstream secret=do-not-log\n    at payment.ts:10:5",
};

test("production error logs exclude arbitrary error details", () => {
  const log = buildErrorLog(context, true);

  assert.deepEqual(log, {
    event: "http_request_error",
    requestId: "req-123",
    method: "POST",
    path: "/api/payments/verify",
    status: 500,
    errorName: "Error",
  });
  assert.equal("errorMessage" in log, false);
  assert.equal("stack" in log, false);
});

test("non-production error logs retain diagnostic details", () => {
  const log = buildErrorLog(context, false);

  assert.equal(log.errorMessage, context.errorMessage);
  assert.equal(log.stack, context.stack);
});

test("links that open something by themselves are not logged", () => {
  assert.equal(loggedPath("/api/seat-groups/abcDEF123"), "/api/seat-groups/:token");
  assert.equal(loggedPath("/api/seat-groups/abcDEF123/end"), "/api/seat-groups/:token/end");
  assert.equal(loggedPath("/api/team-invitations/abc"), "/api/team-invitations/:token");
  assert.equal(loggedPath("/api/bookings/stalls/pass/abc"), "/api/bookings/stalls/pass/:token");
  assert.equal(loggedPath("/api/public/events/e1/seats"), "/api/public/events/e1/seats");
});
