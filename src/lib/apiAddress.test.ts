import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every source file of the app, without the tests. */
const sources = (readdirSync("src", { recursive: true }) as string[])
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
  .map((file) => ({ file, text: readFileSync(join("src", file), "utf8") }));

describe("addresses of the API", () => {
  // A path kept in a const is given to `api`, which adds the address itself.
  it("a picture or link the API serves is built with apiUrl, because on a server the API has its own address", () => {
    const bare = sources.flatMap(({ file, text }) =>
      text.split("\n").filter((line) => /(?:\bsrc|\bhref|[a-z]Url)\s*[=:]\s*[^,;]*["'`]\/(?:api|uploads)\//.test(line) && !line.includes("apiUrl(") && !/^\s*const /.test(line)).map((line) => `${file}: ${line.trim()}`),
    );
    expect(sources.length).toBeGreaterThan(300);
    expect(bare).toEqual([]);
  });
});
