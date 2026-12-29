import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { periodFromParams, periodWords, withoutReportLimits } from "@/lib/reportPeriod";

/** Says that a report opened from a link is limited to some dates or one kind, and takes that limit off. */
export function ReportLimitsNote({ what }: { what: string }) {
  const [params, setParams] = useSearchParams();
  const period = periodFromParams(params);
  if (!period && !params.get("type")) return null;
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-3 rounded-xl border border-border bg-card px-4 py-1 text-sm">
      <span>Showing {what}{period ? `, ${periodWords(period)}` : ""}</span>
      <Button type="button" variant="link" className="h-11 px-0" onClick={() => setParams(withoutReportLimits(params), { replace: true })}>Show all</Button>
    </p>
  );
}
