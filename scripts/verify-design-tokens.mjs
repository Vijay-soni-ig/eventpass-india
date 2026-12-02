// Design-system guard: fails when application code bypasses the design tokens.
//
// Checked in src/**/*.tsx|ts:
//   raw-palette    Tailwind palette colours (bg-amber-500, text-slate-600, ...). Use semantic tokens:
//                  primary, success, warning, destructive, info (+ their -ink text variants), muted, brand-*.
//   color-literal  Hex, rgb() or hsl() colour literals in components. Add a token in src/index.css instead.
//   tiny-text      Arbitrary font sizes below 12px (text-[10px]). Use text-xs (12px) or larger; captions are text-caption.
//   arbitrary-motion  Inline transition/animation durations (duration-[...], duration-500/700/1000). Use duration-fast|base|slow.
//   native-dialog  window.confirm/alert/prompt. Use useConfirm() from components/ui/confirm-dialog (or a toast).
//
// Existing debt is frozen in scripts/design-token-baseline.json: a file may only go down, never up,
// and new files start at zero. After removing debt, run `node scripts/verify-design-tokens.mjs --update`
// to lower the baseline. See docs/design-system/EXHIBITTIX_DESIGN_SYSTEM.md.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

const root = process.cwd();
const baselinePath = join(root, "scripts/design-token-baseline.json");
const update = process.argv.includes("--update");

const palette = "red|green|blue|amber|yellow|emerald|slate|gray|zinc|neutral|stone|purple|indigo|teal|cyan|orange|rose|sky|violet|pink|lime|fuchsia";
const rules = {
  "raw-palette": new RegExp(`\\b(?:bg|text|border|ring|from|to|via|fill|stroke|outline|divide|decoration|shadow|placeholder|accent|caret|ring-offset)-(?:${palette})-\\d{2,3}\\b`, "g"),
  "color-literal": /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-zA-Z-])|\brgba?\(\s*\d|\bhsla?\(\s*\d/g,
  "tiny-text": /\btext-\[(?:[0-9]|1[01])(?:\.\d+)?px\]|\btext-\[0\.[0-6]\d*rem\]/g,
  "arbitrary-motion": /\bduration-\[[^\]]+\]|\bduration-(?:500|700|1000)\b/g,
  "native-dialog": /\bwindow\.(?:confirm|alert|prompt)\(/g,
};

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(file)));
    else if (/\.(tsx|ts)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(file);
  }
  return out;
}

const counts = {};
for (const file of await walk(join(root, "src"))) {
  const content = await readFile(file, "utf8");
  const rel = relative(root, file);
  for (const [rule, regex] of Object.entries(rules)) {
    const n = (content.match(regex) || []).length;
    if (n > 0) (counts[rel] ??= {})[rule] = n;
  }
}

if (update) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(baselinePath, JSON.stringify(sorted, null, 2) + "\n");
  console.log(`Design-token baseline updated: ${Object.keys(sorted).length} files with frozen debt.`);
  process.exit(0);
}

const baseline = JSON.parse(await readFile(baselinePath, "utf8"));
const failures = [];
const improvements = [];
for (const [file, byRule] of Object.entries(counts)) {
  for (const [rule, n] of Object.entries(byRule)) {
    const allowed = baseline[file]?.[rule] ?? 0;
    if (n > allowed) failures.push(`${file}: ${rule} ${n} (baseline ${allowed})`);
  }
}
for (const [file, byRule] of Object.entries(baseline)) {
  for (const [rule, allowed] of Object.entries(byRule)) {
    if ((counts[file]?.[rule] ?? 0) < allowed) improvements.push(`${file}: ${rule}`);
  }
}

if (failures.length) {
  console.error("Design-token contract FAIL. Use the semantic tokens instead of raw values:");
  for (const f of failures) console.error(`- ${f}`);
  process.exit(1);
}
const total = Object.values(counts).reduce((sum, r) => sum + Object.values(r).reduce((a, b) => a + b, 0), 0);
console.log(`Design-token contract PASS (${total} frozen legacy uses remaining).`);
if (improvements.length) console.log(`Baseline can be lowered for ${improvements.length} entries: run with --update.`);
