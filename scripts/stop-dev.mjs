// Stops dev servers (Vite, API) left running from an earlier `npm run dev:all`.
// On Windows they keep Prisma's query engine DLL open, which makes
// `prisma generate` fail with EPERM. Only processes whose command line
// mentions this project folder are stopped; this script and its parents are spared.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') process.exit(0);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').toLowerCase();
const ps = (cmd) =>
  execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' });

const rows = JSON.parse(
  ps(
    "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress",
  ) || '[]',
);
const byPid = new Map(rows.map((r) => [r.ProcessId, r]));

const spared = new Set();
for (let pid = process.pid; pid && !spared.has(pid); pid = byPid.get(pid)?.ParentProcessId) {
  spared.add(pid);
}

const targets = rows.filter(
  (r) =>
    /^node(\.exe)?$/i.test(r.Name) &&
    !spared.has(r.ProcessId) &&
    (r.CommandLine || '').toLowerCase().replace(/\//g, '\\').includes(root),
);

for (const r of targets) {
  try {
    execFileSync('taskkill', ['/PID', String(r.ProcessId), '/T', '/F'], { stdio: 'ignore' });
    console.log(`Stopped leftover dev process ${r.ProcessId}`);
  } catch {
    /* already gone */
  }
}
