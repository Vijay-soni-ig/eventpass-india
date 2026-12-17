import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("generated nginx known-routes map (real 404 status for unknown URLs)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "known-routes-"));
  const file = path.join(dir, "00-known-routes.conf");
  execFileSync("node", ["scripts/generate-known-routes.mjs", file], { stdio: "pipe" });
  const conf = readFileSync(file, "utf8");
  // Same matching nginx does: the first quoted "~regex" entry that matches means known.
  const patterns = [...conf.matchAll(/"~([^"]+)" 1;/g)].map((m) => new RegExp(m[1]));
  const known = (url: string) => patterns.some((re) => re.test(url));

  it("knows the public pages, parameterised pages and private dashboards", () => {
    for (const url of ["/", "/events", "/pricing", "/help", "/event/abc-123", "/events/in/pune", "/organizers/some-slug", "/organizer/events/1/tickets", "/platform/payments", "/auth"]) {
      expect(known(url), url).toBe(true);
    }
  });

  it("does not know made-up URLs", () => {
    for (const url of ["/nope", "/events/a/b/c/d", "/pricing/extra", "/wp-login.php", "/.env", "/event"]) {
      expect(known(url), url).toBe(false);
    }
  });
});
