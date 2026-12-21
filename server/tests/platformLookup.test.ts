import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => { await stop(); });

test("admin lookup finds a person by email, needs 3 characters, and is admin only", async () => {
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const visitor = await login(baseUrl, "visitor01@eventpass.test");
  const get = (token: string, q: string) => fetch(`${baseUrl}/api/platform/lookup?q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await get(visitor, "visitor01")).status, 403);
  assert.equal((await get(admin, "ab")).status, 400);
  const res = await get(admin, "visitor01@eventpass");
  assert.equal(res.status, 200);
  const body = await res.json() as { users: Array<{ email: string }>; tickets: unknown[]; orders: unknown[]; payments: unknown[] };
  assert.ok(body.users.some((u) => u.email === "visitor01@eventpass.test"));
  assert.ok(Array.isArray(body.tickets) && Array.isArray(body.orders) && Array.isArray(body.payments));
  const none = await (await get(admin, "zzz-no-such-thing")).json() as { users: unknown[] };
  assert.equal(none.users.length, 0);
});
