#!/usr/bin/env node
// Fails when the frontend links to an in-app path that no <Route> in
// src/App.tsx can match (the cause of "click an event -> 404", where a card
// linked to /events/:id while the route is /event/:id).
//
// Scans every string/template literal in src/ that starts with "/" and whose
// first segment is (or is a one-letter plural/singular near-miss of) a real
// top-level route segment, then checks it against the route table. Template
// placeholders (${...}) are treated as one path segment.
//
// Usage: node scripts/verify-route-links.mjs   (exit 1 on any broken link)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "src");

// Literals that are intentionally not routes: path prefixes/constants, not links.
const ALLOWED = new Set([
  "/event", // lib/publicUrls.ts EVENT_PATH_PREFIX (an id is appended)
]);
// "/help/<topic>" etc. are not routes; keep this list empty — add only with a reason.

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) out.push(p);
  }
  return out;
}

const app = fs.readFileSync(path.join(src, "App.tsx"), "utf8");
const topLevel = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]).filter((r) => r.startsWith("/"));
// Nested (relative-path) children of the organizer exhibition workspace route.
const nested = [...app.matchAll(/<Route\s+path="([a-z-]+)"\s+element=\{<Event\w+ \/>\}\s*\/>/g)].map(
  (m) => "/organizer/exhibitions/:id/" + m[1]
);
const routes = [...topLevel, ...nested];
const matchers = routes.map((r) => new RegExp("^" + r.replace(/:[^/]+/g, "[^/]+").replace(/\//g, "\\/") + "\\/?$"));
const isRoute = (p) => matchers.some((re) => re.test(p));
const firstSegments = new Set(routes.map((r) => r.split("/")[1]));

const SKIP_PREFIX = /^\/(api|assets|lovable|src|node_modules|images?|uploads?|static)\b/;
const SKIP_EXT = /\.(png|jpe?g|svg|webp|ico|pdf|xml|txt|json|css|js|csv|mp4|woff2?)(\?|$)/;

const broken = [];
for (const file of walk(src)) {
  if (file.endsWith("App.tsx")) continue;
  const text = fs.readFileSync(file, "utf8");
  const lines = text.split("\n");
  const literal = /(["'`])(\/[A-Za-z][^"'`\n]*?)\1/g;
  let m;
  while ((m = literal.exec(text))) {
    const raw = m[2];
    const lineNo = text.slice(0, m.index).split("\n").length;
    if (/^\s*(import|export .* from)/.test(lines[lineNo - 1])) continue;
    if (SKIP_PREFIX.test(raw) || SKIP_EXT.test(raw) || ALLOWED.has(raw)) continue;
    const normalised = raw.split("?")[0].split("#")[0].replace(/\$\{[^}]*\}/g, ":x").replace(/\/$/, "");
    if (normalised.includes(" ")) continue;
    const seg = normalised.split("/")[1];
    const looksLikeRoute = [...firstSegments].some(
      (s) => s === seg || s === seg + "s" || s + "s" === seg || s.replace(/-/g, "") === seg
    );
    if (looksLikeRoute && !isRoute(normalised)) {
      broken.push(`${path.relative(root, file).replace(/\\/g, "/")}:${lineNo}  ${raw}`);
    }
  }
}

if (broken.length) {
  console.error(`Route link check FAILED — ${broken.length} link(s) match no <Route> in src/App.tsx:\n`);
  console.error(broken.join("\n"));
  process.exit(1);
}
console.log(`Route link check passed (${routes.length} routes).`);
