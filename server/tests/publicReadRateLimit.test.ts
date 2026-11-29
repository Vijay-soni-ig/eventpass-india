import assert from "node:assert/strict";
import test from "node:test";

process.env.NODE_ENV = "test";

import { app } from "../src/app";

async function withServer<T>(run: (baseUrl: string) => Promise<T>): Promise<T> {
  const server = app.listen(0);
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("public exhibition discovery reads are rate limited", async () => {
  await withServer(async (baseUrl) => {
    // Sent in bounded batches: opening 300+ sockets at once overflows the listen
    // backlog on Windows (ECONNREFUSED). The limiter still sees every request.
    const responses: Response[] = [];
    for (let sent = 0; sent < 301; sent += 40) {
      const batch = Math.min(40, 301 - sent);
      responses.push(
        ...(await Promise.all(
          Array.from({ length: batch }, () =>
            fetch(`${baseUrl}/api/public/exhibitions`, {
              headers: { "X-Forwarded-For": "198.51.100.42" },
            }),
          ),
        )),
      );
    }

    // Concurrent responses can complete in a different order than requests
    // were created. Assert the rate-limit totals, not response array position.
    const rateLimited = responses.filter((response) => response.status === 429).length;
    assert.equal(rateLimited, 1);
    assert.equal(responses.length - rateLimited, 300);
  });
});
