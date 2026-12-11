import { Router } from "express";
import { z } from "zod";
import { dateString } from "../lib/validation";
import { logAudit } from "../lib/audit";
import { MAX_REPORT_EXPORT_ROWS, REPORT_EXPORTS, reportCsv, reportSummary, type ReportRange } from "../lib/platformReports";

/** Mounted under /api/platform, which is platform-admin only. */
const router = Router();

const rangeQuery = z
  .object({ from: dateString, to: dateString })
  .transform(({ from, to }) => ({ from: new Date(from), to: new Date(to) }))
  .refine(({ from, to }) => from <= to, { message: "The period must start before it ends" });

function parseRange(query: unknown): ReportRange | string {
  const parsed = rangeQuery.safeParse(query);
  return parsed.success ? parsed.data : parsed.error.issues[0].message;
}

router.get("/summary", async (req, res) => {
  const range = parseRange(req.query);
  if (typeof range === "string") return res.status(400).json({ error: range });
  return res.json(await reportSummary(range));
});

router.get("/:report/export", async (req, res) => {
  const report = z.enum(REPORT_EXPORTS).safeParse(req.params.report);
  if (!report.success) return res.status(404).json({ error: "Unknown report" });
  const range = parseRange(req.query);
  if (typeof range === "string") return res.status(400).json({ error: range });
  const result = await reportCsv(report.data, range);
  if (!result) {
    return res.status(413).json({ error: `Export is limited to ${MAX_REPORT_EXPORT_ROWS.toLocaleString("en-US")} rows. Pick a shorter period and try again.` });
  }
  await logAudit({
    actorUserId: req.user!.id,
    action: "platform.report_exported",
    entityType: "Report",
    metadata: { report: report.data, count: result.count, from: range.from.toISOString(), to: range.to.toISOString() },
  });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${report.data}-report-${range.from.toISOString().slice(0, 10)}-to-${range.to.toISOString().slice(0, 10)}.csv"`);
  return res.send(result.csv);
});

export default router;
