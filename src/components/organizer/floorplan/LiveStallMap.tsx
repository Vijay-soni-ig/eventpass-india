import { useMemo, useState } from "react";
import { Printer, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { ZoomableFloorPlanCanvas } from "@/components/floorplan/ZoomableFloorPlanCanvas";
import { FloorPlanElementsLayer } from "@/components/floorplan/FloorPlanElementShape";
import { STALL_STATUS_CLASSES } from "@/components/floorplan/stallStatusPalette";
import { useFloorPlan, useFloorPlans } from "@/hooks/organizer/useFloorPlanLayout";
import { useLiveStalls } from "@/hooks/organizer/useLiveStalls";
import { cn, resolveAssetUrl } from "@/lib/utils";
import { COLDEST_HEAT, heatLevel, recentActivity, summarizeLive, timeAgo, type LiveStall } from "@/lib/liveMap";
import { openPrintWindow, type PrintModel } from "@/lib/printFloorPlan";
import { formatShortDate } from "@/lib/dateFormat";
import { stallsOnMap } from "@/lib/floorPlanPage";
import { formatMoney } from "@/lib/money";

type Mode = "status" | "heat";

const money = (value: number) => formatMoney(Math.round(value));
const toNumber = (value: string | number) => (typeof value === "number" ? value : Number(value));

/**
 * The organizer's live view of a published plan: who has each stall right now, refreshed every few seconds, with an
 * optional heat colouring that shows where bookings are happening, and print copies for signage and exhibitor kits.
 */
export function LiveStallMap({ exhibitionId, hallId, exhibitionName }: { exhibitionId: string; hallId?: string; exhibitionName: string }) {
  const { data: plans, isLoading: plansLoading, isError: plansError, refetch: refetchPlans } = useFloorPlans(exhibitionId);
  const published = plans?.find((p) => p.status === "published" && (!hallId || p.hallId === hallId));
  const { data: detail, isLoading: detailLoading, isError: detailError } = useFloorPlan(exhibitionId, published?.id);
  const live = useLiveStalls(exhibitionId);
  const [mode, setMode] = useState<Mode>("status");

  const stallById = useMemo(() => new Map((live.data?.stalls ?? []).map((s) => [s.id, s])), [live.data]);
  // The counts and the activity list are about this hall's map, not every stall of the exhibition.
  const mapStalls = useMemo(
    () => stallsOnMap(live.data?.stalls ?? [], new Set((detail?.objects ?? []).map((o) => o.stallId))),
    [live.data, detail]
  );
  const summary = useMemo(() => summarizeLive(mapStalls), [mapStalls]);
  const activity = useMemo(() => recentActivity(mapStalls, 8), [mapStalls]);
  const offMap = (live.data?.stalls.length ?? 0) - mapStalls.length;

  if (plansLoading || (published && detailLoading) || (live.isLoading && !live.data)) return <LoadingState label="Loading the live map..." />;
  if (plansError || detailError || live.isError) {
    return <ErrorState title="Couldn't load the live map" description="Check your connection and try again." onRetry={() => { void refetchPlans(); void live.refetch(); }} />;
  }
  if (!published || !detail) {
    return <EmptyState title="Nothing published yet" description="Publish a floor plan from the Editor tab to follow bookings live." />;
  }

  const objects = detail.objects.filter((o) => stallById.has(o.stallId));
  const now = Date.now();

  function print(withExhibitors: boolean) {
    if (!detail) return;
    const model: PrintModel = {
      title: exhibitionName,
      subtitle: `${detail.floorPlan.name}${withExhibitors ? " · organizer copy with exhibitors" : ""}`,
      canvasWidth: toNumber(detail.floorPlan.canvasWidth),
      canvasHeight: toNumber(detail.floorPlan.canvasHeight),
      backgroundUrl: resolveAssetUrl(detail.floorPlan.backgroundUrl),
      backgroundOpacity: detail.floorPlan.backgroundOpacity,
      backgroundFit: detail.floorPlan.backgroundFit,
      showExhibitors: withExhibitors,
      elements: (detail.elements ?? []).map((e) => ({ type: e.type, label: e.label, x: toNumber(e.x), y: toNumber(e.y), width: toNumber(e.width), height: toNumber(e.height), rotation: toNumber(e.rotation) })),
      objects: objects.map((o) => {
        const s = stallById.get(o.stallId) as LiveStall;
        return {
          x: toNumber(o.x),
          y: toNumber(o.y),
          width: toNumber(o.width),
          height: toNumber(o.height),
          rotation: toNumber(o.rotation),
          zIndex: o.zIndex,
          labelVisible: o.labelVisible,
          // A held stall prints as reserved, like it reads to the public.
          stall: { code: s.code, stallType: s.stallType, size: null, zone: s.zone, price: s.price, status: s.status === "available" && s.holdActive ? "reserved" : s.status, exhibitorName: s.exhibitorName ?? s.heldForName },
        };
      }),
    };
    if (!openPrintWindow(model)) toast.error("Your browser blocked the print window. Allow pop-ups for this site and try again.");
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Booked" value={`${summary.bookedPercent}%`} note={`${summary.total - summary.available} of ${summary.total} stalls on this map`} />
        <Stat label="Sold" value={String(summary.sold)} note={money(summary.soldValue)} tone="success" />
        <Stat label="Reserved" value={String(summary.reserved)} note={`${money(summary.reservedValue)} pending`} tone="warning" />
        <Stat label="Held" value={String(summary.held)} note="by the organizer" />
        <Stat label="Available" value={String(summary.available)} note="open to book" tone="primary" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2" role="group" aria-label="Colour the map by">
          <span className="text-xs font-medium text-muted-foreground">Colour by</span>
          <Button type="button" size="sm" variant={mode === "status" ? "secondary" : "outline"} aria-pressed={mode === "status"} onClick={() => setMode("status")}>
            Status
          </Button>
          <Button type="button" size="sm" variant={mode === "heat" ? "secondary" : "outline"} aria-pressed={mode === "heat"} onClick={() => setMode("heat")}>
            Recent bookings
          </Button>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground" aria-live="polite" data-testid="live-updated">
            {live.isFetching ? "Updating..." : `Updated ${timeAgo(live.data?.asOf ?? new Date().toISOString())}`} · refreshes every 15 s
          </span>
          <Button type="button" size="icon" variant="outline" aria-label="Refresh now" onClick={() => void live.refetch()} disabled={live.isFetching}>
            <RefreshCw className={cn("h-4 w-4", live.isFetching && "animate-spin")} />
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => print(false)}>
            <Printer className="mr-1 h-4 w-4" />
            Print map
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => print(true)}>
            <Printer className="mr-1 h-4 w-4" />
            Print with exhibitors
          </Button>
        </div>
      </div>

      {mode === "heat" && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" aria-label="Heat scale">
          <span>Older</span>
          <div className="flex overflow-hidden rounded border border-border" aria-hidden>
            {[COLDEST_HEAT, 0.25, 0.4, 0.6, 0.8, 1].map((level) => (
              <div key={level} className="h-3 w-6" style={{ backgroundColor: `hsl(var(--destructive) / ${level})` }} />
            ))}
          </div>
          <span>Last hour</span>
          <span className="ml-2">Free stalls are grey.</span>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <ZoomableFloorPlanCanvas
          canvasWidth={toNumber(detail.floorPlan.canvasWidth)}
          canvasHeight={toNumber(detail.floorPlan.canvasHeight)}
          backgroundUrl={resolveAssetUrl(detail.floorPlan.backgroundUrl)}
          background={{ opacity: detail.floorPlan.backgroundOpacity, brightness: detail.floorPlan.backgroundBrightness, fit: detail.floorPlan.backgroundFit }}
          overview={objects.map((o) => ({ x: toNumber(o.x), y: toNumber(o.y), width: toNumber(o.width), height: toNumber(o.height), emphasis: stallById.get(o.stallId)?.status !== "available" }))}
        >
          <FloorPlanElementsLayer elements={detail.elements ?? []} />
          {objects.map((object) => {
            const stall = stallById.get(object.stallId) as LiveStall;
            const held = stall.status === "available" && stall.holdActive;
            const heat = mode === "heat" ? heatLevel(stall, now) : 0;
            return (
              <div
                key={object.id}
                title={[stall.code, stall.exhibitorName ?? (held ? `Held for ${stall.heldForName}` : null), stall.status !== "available" ? `${stall.status} ${timeAgo(stall.updatedAt)}` : "available", money(stall.price)].filter(Boolean).join(" · ")}
                className={cn(
                  "absolute flex flex-col items-center justify-center overflow-hidden rounded-md border-2 px-0.5 text-center",
                  mode === "status" && (held ? "border-warning bg-warning/10 border-dashed" : STALL_STATUS_CLASSES[stall.status]),
                  mode === "heat" && (heat === 0 ? "border-border bg-muted" : "border-destructive")
                )}
                style={{
                  left: toNumber(object.x),
                  top: toNumber(object.y),
                  width: toNumber(object.width),
                  height: toNumber(object.height),
                  zIndex: object.zIndex,
                  transform: toNumber(object.rotation) ? `rotate(${toNumber(object.rotation)}deg)` : undefined,
                  ...(mode === "heat" && heat > 0 ? { backgroundColor: `hsl(var(--destructive) / ${heat})` } : {}),
                }}
              >
                {object.labelVisible && <span className="max-w-full truncate text-xs font-semibold text-foreground">{stall.code}</span>}
                {(stall.exhibitorName || held) && toNumber(object.height) >= 44 && (
                  <span className="max-w-full truncate text-xs leading-tight text-foreground/80">{stall.exhibitorName ?? stall.heldForName}</span>
                )}
              </div>
            );
          })}
        </ZoomableFloorPlanCanvas>

        <aside aria-label="Latest booking activity" className="space-y-2 rounded-xl border border-border bg-card p-3">
          <h3 className="text-sm font-semibold">Latest activity</h3>
          {activity.length === 0 ? (
            <p className="text-sm text-muted-foreground">No bookings yet. They appear here the moment they happen.</p>
          ) : (
            <ul className="divide-y divide-border">
              {activity.map((s) => (
                <li key={s.id} className="py-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-medium">{s.code ?? s.id.slice(0, 6)}</span>
                    <span className="text-xs text-muted-foreground">{timeAgo(s.updatedAt)}</span>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {s.exhibitorName ?? "An exhibitor"} · {s.status === "sold" ? "sold" : "reserved"} · {money(s.price)}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {published.publishedAt && <p className="pt-1 text-xs text-muted-foreground">Plan published {formatShortDate(published.publishedAt)}.</p>}
          {offMap > 0 && (
            <p className="text-xs text-muted-foreground">
              {offMap} {offMap === 1 ? "stall of this exhibition isn't" : "stalls of this exhibition aren't"} on this map and not counted here.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

function Stat({ label, value, note, tone }: { label: string; value: string; note: string; tone?: "success" | "warning" | "primary" }) {
  return (
    <div className={cn("rounded-xl border p-3", tone === "success" && "border-success/30 bg-success/10", tone === "warning" && "border-warning/30 bg-warning/10", tone === "primary" && "border-primary/30 bg-primary/10", !tone && "border-border bg-card")}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      <p className="truncate text-xs text-muted-foreground">{note}</p>
    </div>
  );
}
