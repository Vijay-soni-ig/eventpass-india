#!/usr/bin/env node
// Lighthouse baseline for the key public pages (redesign plan, PR 0).
//
// Usage (against a production build, see docs/perf/LIGHTHOUSE_BASELINE.md):
//   node scripts/lighthouse-baseline.mjs --base http://127.0.0.1:4173 --event <published event id> [--out docs/perf/lighthouse-baseline.json]
//
// Lighthouse is not a project dependency; the script runs a pinned version through npx so CI and
// laptops measure with the same engine. Set CHROME_PATH if Chrome is not on the default path.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LIGHTHOUSE = "lighthouse@12.8.2";
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"];

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1]]);
    return pairs;
  }, []),
);
const base = (args.base || "http://127.0.0.1:4173").replace(/\/$/, "");
if (!args.event) {
  console.error("Pass --event <id of a published event> so the event detail page is measured.");
  process.exit(2);
}

const pages = [
  ["home", "/"],
  ["events", "/events"],
  ["event-detail", `/event/${args.event}`],
  ["organizers", "/organizers"],
  ["exhibitors", "/exhibitors"],
  ["pricing", "/pricing"],
  ["auth", "/auth"],
  ["how-booking-works", "/how-booking-works"],
];

const workDir = mkdtempSync(join(tmpdir(), "lh-"));
const results = [];

for (const [name, path] of pages) {
  for (const formFactor of ["mobile", "desktop"]) {
    const output = join(workDir, `${name}-${formFactor}.json`);
    const lhArgs = [
      "--yes", LIGHTHOUSE, `${base}${path}`,
      "--quiet", "--output=json", `--output-path=${output}`,
      `--only-categories=${CATEGORIES.join(",")}`,
      "--chrome-flags=--headless=new --no-sandbox",
    ];
    if (formFactor === "desktop") lhArgs.push("--preset=desktop");
    execFileSync("npx", lhArgs, { stdio: ["ignore", "ignore", "inherit"] });

    const report = JSON.parse(readFileSync(output, "utf8"));
    const score = (key) => Math.round((report.categories[key]?.score ?? 0) * 100);
    const metric = (key) => report.audits[key]?.numericValue ?? null;
    const row = {
      page: name,
      path: path.startsWith("/event/") ? "/event/:id" : path,
      formFactor,
      performance: score("performance"),
      accessibility: score("accessibility"),
      bestPractices: score("best-practices"),
      seo: score("seo"),
      lcpMs: Math.round(metric("largest-contentful-paint")),
      tbtMs: Math.round(metric("total-blocking-time")),
      cls: Number((metric("cumulative-layout-shift") ?? 0).toFixed(3)),
    };
    results.push(row);
    console.log(
      `${row.page.padEnd(18)} ${formFactor.padEnd(7)} perf ${row.performance} a11y ${row.accessibility} bp ${row.bestPractices} seo ${row.seo}` +
        `  LCP ${(row.lcpMs / 1000).toFixed(1)}s TBT ${row.tbtMs}ms CLS ${row.cls}`,
    );
  }
}

if (args.out) {
  writeFileSync(
    args.out,
    `${JSON.stringify({ lighthouse: LIGHTHOUSE, measuredAt: new Date().toISOString(), base, results }, null, 2)}\n`,
  );
  console.log(`Wrote ${args.out}`);
}
