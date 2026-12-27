import { useMemo, useState } from "react";
import { Printer, QrCode, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { ZoomableFloorPlanCanvas } from "@/components/floorplan/ZoomableFloorPlanCanvas";
import { HallSignsDialog } from "@/components/organizer/floorplan/HallSignsDialog";
import { FloorPlanElementsLayer } from "@/components/floorplan/FloorPlanElementShape";
import { STALL_LEGEND_SWATCH, STALL_STATUS_CLASSES } from "@/components/floorplan/stallStatusPalette";
import { useFloorPlan, useFloorPlans } from "@/hooks/organizer/useFloorPlanLayout";
import { useLiveLeads, useLiveStalls } from "@/hooks/organizer/useLiveStalls";
import { HallView3D } from "@/components/floorplan/hallView3dSupport";
import { DEFAULT_VIEW } from "@/components/floorplan/floorPlanView";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import type { StallType } from "@/types/exhibitor";
import { cn, resolveAssetUrl } from "@/lib/utils";
import { busiestStalls, COLDEST_HEAT, heatLevel, pulseLevels, quietStalls, recentActivity, summarizeLive, timeAgo, type LiveStall } from "@/lib/liveMap";
import { openPrintWindow, type PrintModel } from "@/lib/printFloorPlan";
import { formatShortDate } from "@/lib/dateFormat";
import { stallsOnMap } from "@/lib/floorPlanPage";
import { formatMoney } from "@/lib/money";

type Mode = "status" | "heat" | "pulse";

const money = (value: number) => formatMoney(Math.round(value));
const toNumber = (value: string | number) => (typeof value === "number" ? value : Number(value));

/**
 * The organizer's live view of a published plan: who has each stall right now, refreshed every few seconds, with an
 * optional heat colouring that shows where bookings are happening, and print copies for signage and exhibitor kits.
 */
export function LiveStallMap({ exhibitionId, hall: chosenHall, exhibitionName }: { exhibitionId: string; hall?: { id: string; name: string }; exhibitionName: string }) {
  const hallId = chosenHall?.id;
  const hallName = chosenHall?.name;
  const { data: plans, isLoading: plansLoading, isError: plansError, refetch: refetchPlans } = useFloorPlans(exhibitionId);
  const published = plans?.find((p) => p.status === "published" && (!hallId || p.hallId === hallId));
  const { data: detail, isLoading: detailLoading, isError: detailError } = useFloorPlan(exhibitionId, published?.id);
  const live = useLiveStalls(exhibitionId);
  const [mode, setMode] = useState<Mode>("status");
  const [signsOpen, setSignsOpen] = useState(false);
  // Visitor scans are read only while that colouring is on.
  const leads = useLiveLeads(exhibitionId, mode === "pulse");
  const pulse = useMemo(() => leads.data?.stalls ?? [], [leads.data]);

  const stallById = useMemo(() => new Map((live.data?.stalls ?? []).map((s) => [s.id, s])), [live.data]);
  // The counts and the activity list are about this hall's map, not every stall of the exhibition.
  const mapStalls = useMemo(
    () => stallsOnMap(live.data?.stalls ?? [], new Set((detail?.objects ?? []).map((o) => o.stallId))),
    [live.data, detail]
  );
  const summary = useMemo(() => summarizeLive(mapStalls), [mapStalls]);
  const activity = useMemo(() => recentActivity(mapStalls, 8), [mapStalls]);
  const offMap = (live.data?.stalls.length ?? 0) - mapStalls.length;
  // In the visitor colouring the scans are refreshed too, and "Updated" follows the older of the two reads.
  const refreshing = live.isFetching || (mode === "pulse" && leads.isFetching);
  const asOf = mode === "pulse" && leads.data && live.data && leads.data.asOf < live.data.asOf ? leads.data.asOf : live.data?.asOf ?? new Date().toISOString();
  const refreshNow = () => {
    void live.refetch();
    if (mode === "pulse") void leads.refetch();
  };
  const busiest = useMemo(() => busiestStalls(mapStalls, pulse), [mapStalls, pulse]);
  const quiet = useMemo(() => quietStalls(mapStalls, pulse), [mapStalls, pulse]);

  // How hot each stall is in the chosen colouring, shared by the 2D map and the 3D hall.
  // Until the first scans arrive there is nothing to colour: "no scans" grey would claim a quiet hall.
  const pulseWaiting = mode === "pulse" && !leads.data;
  const heat = useMemo(() => {
    if (mode === "pulse") return leads.data ? pulseLevels(pulse) : null;
    if (mode === "heat") {
      const now = Date.now();
      return new Map((live.data?.stalls ?? []).map((stall) => [stall.id, heatLevel(stall, now)]));
    }
    return null;
  }, [mode, pulse, live.data, leads.data]);

  // The same hall for the 3D view: who has each stall, a held stall reading as reserved like it does to the public.
  const hall: PublicFloorPlan | null = useMemo(() => {
    if (!detail) return null;
    return {
      id: detail.floorPlan.id,
      exhibitionId,
      name: detail.floorPlan.name,
      ...(hallId && hallName ? { hall: { id: hallId, name: hallName } } : {}),
      backgroundUrl: resolveAssetUrl(detail.floorPlan.backgroundUrl),
      backgroundOpacity: detail.floorPlan.backgroundOpacity,
      backgroundBrightness: detail.floorPlan.backgroundBrightness,
      backgroundFit: detail.floorPlan.backgroundFit,
      canvasWidth: detail.floorPlan.canvasWidth,
      canvasHeight: detail.floorPlan.canvasHeight,
      publishedAt: detail.floorPlan.publishedAt,
      elements: detail.elements ?? [],
      objects: detail.objects.flatMap((object) => {
        const stall = stallById.get(object.stallId);
        if (!stall) return [];
        const name = stall.exhibitorName ?? (stall.holdActive ? stall.heldForName : null);
        return [{
          id: object.id,
          stallId: object.stallId,
          x: object.x,
          y: object.y,
          width: object.width,
          height: object.height,
          rotation: object.rotation,
          zIndex: object.zIndex,
          labelVisible: object.labelVisible,
          stall: {
            id: stall.id,
            code: stall.code,
            // The live read sends the type as plain text; it is one of the known stall types.
            stallType: stall.stallType as StallType | null,
            zone: stall.zone,
            price: stall.price,
            status: stall.status === "available" && stall.holdActive ? "reserved" : stall.status,
            ...(name ? { exhibitor: { name, logoUrl: null } } : {}),
          },
        }];
      }),
    };
  }, [detail, exhibitionId, stallById, hallId, hallName]);

  if (plansLoading || (published && detailLoading) || (live.isLoading && !live.data)) return <LoadingState label="Loading the live map..." />;
  if (plansError || detailError || live.isError) {
    return <ErrorState title="Couldn't load the live map" description="Check your connection and try again." onRetry={() => { void refetchPlans(); void live.refetch(); }} />;
  }
  if (!published || !detail) {
    return <EmptyState title="Nothing published yet" description="Publish a floor plan from the Editor tab to follow bookings live." />;
  }

  const objects = detail.objects.filter((o) => stallById.has(o.stallId));

  function print(withExhibitors: boolean) {
    if (!detail) return;
    const model: PrintModel = {
      title: exhibitionName,
      subtitle: `${hallName ?? detail.floorPlan.name}${withExhibitors ? " · organizer copy with exhibitors" : ""}`,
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
      {hall && <HallSignsDialog open={signsOpen} onOpenChange={setSignsOpen} exhibitionId={exhibitionId} exhibitionName={exhibitionName} plan={hall} />}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Booked" value={`${summary.bookedPercent}%`} note={`${summary.total - summary.available} of ${summary.total} stalls on this map`} />
        <Stat label="Sold" value={String(summary.sold)} note={money(summary.soldValue)} swatch={STALL_LEGEND_SWATCH.sold} />
        <Stat label="Reserved" value={String(summary.reserved)} note={`${money(summary.reservedValue)} pending`} swatch={STALL_LEGEND_SWATCH.reserved} />
        <Stat label="Held" value={String(summary.held)} note="for an exhibitor" swatch="border-dashed border-warning bg-warning/10" />
        <Stat label="Available" value={String(summary.available)} note="open to book" swatch={STALL_LEGEND_SWATCH.available} />
      </div>

      {!!detail.mapViews?.total && (
        <p className="text-sm text-muted-foreground" data-testid="map-views">
          Visitors and exhibitors opened this hall's map {detail.mapViews.total} {detail.mapViews.total === 1 ? "time" : "times"}, {detail.mapViews.in3d} of them in 3D.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2" role="group" aria-label="Colour the map by">
          <span className="text-xs font-medium text-muted-foreground">Colour by</span>
          <Button type="button" size="sm" variant={mode === "status" ? "secondary" : "outline"} aria-pressed={mode === "status"} onClick={() => setMode("status")}>
            Status
          </Button>
          <Button type="button" size="sm" variant={mode === "heat" ? "secondary" : "outline"} aria-pressed={mode === "heat"} onClick={() => setMode("heat")}>
            Recent bookings
          </Button>
          <Button type="button" size="sm" variant={mode === "pulse" ? "secondary" : "outline"} aria-pressed={mode === "pulse"} onClick={() => setMode("pulse")}>
            Visitor activity
          </Button>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground" aria-live="polite" data-testid="live-updated">
            {refreshing ? "Updating..." : `Updated ${timeAgo(asOf)}`} · refreshes every 15 s
          </span>
          <Button type="button" size="icon" variant="outline" aria-label="Refresh now" onClick={refreshNow} disabled={refreshing}>
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => print(false)}>
            <Printer className="mr-1 h-4 w-4" />
            Print map
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => print(true)}>
            <Printer className="mr-1 h-4 w-4" />
            Print with exhibitors
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setSignsOpen(true)}>
            <QrCode className="mr-1 h-4 w-4" />
            Print signs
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

      {mode === "pulse" && !leads.data && (
        leads.isError ? (
          <p key="pulse-error" role="alert" className="text-xs text-destructive">Couldn't load visitor activity. It retries on the next refresh.</p>
        ) : (
          <p key="pulse-loading" role="status" className="text-xs text-muted-foreground">Loading visitor activity...</p>
        )
      )}

      {mode === "pulse" && leads.data && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" aria-label="Activity scale">
          <span>No scans</span>
          <div className="flex overflow-hidden rounded border border-border" aria-hidden>
            {[0, COLDEST_HEAT, 0.4, 0.6, 0.8, 1].map((level) => (
              <div key={level} className={cn("h-3 w-6", level === 0 && "bg-muted")} style={level > 0 ? { backgroundColor: `hsl(var(--destructive) / ${level})` } : undefined} />
            ))}
          </div>
          <span>Busiest</span>
          <span className="ml-2">Lead scans in the last hour; the last 15 minutes count double.</span>
          {leads.isError && <span role="alert" className="text-destructive">Couldn't refresh visitor activity. Showing the last scans loaded; it retries on the next refresh.</span>}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <ZoomableFloorPlanCanvas
          canvasWidth={toNumber(detail.floorPlan.canvasWidth)}
          canvasHeight={toNumber(detail.floorPlan.canvasHeight)}
          backgroundUrl={resolveAssetUrl(detail.floorPlan.backgroundUrl)}
          background={{ opacity: detail.floorPlan.backgroundOpacity, brightness: detail.floorPlan.backgroundBrightness, fit: detail.floorPlan.backgroundFit }}
          overview={objects.map((o) => ({ x: toNumber(o.x), y: toNumber(o.y), width: toNumber(o.width), height: toNumber(o.height), emphasis: stallById.get(o.stallId)?.status !== "available" }))}
          view3d={hall ? ({ resetToken, focus, walk, onLost }) => (
            <HallView3D
              floorPlan={hall}
              view={DEFAULT_VIEW}
              // While the first scans load, every stall stays plain, as on the 2D map.
              heat={pulseWaiting ? "pending" : heat}
              showPeople={false}
              selectedStallId={null}
              onSelectStall={() => undefined}
              canSelect={() => false}
              resetToken={resetToken}
              focus={focus}
              walk={walk}
              onLost={onLost}
            />
          ) : undefined}
        >
          <FloorPlanElementsLayer elements={detail.elements ?? []} />
          {objects.map((object) => {
            const stall = stallById.get(object.stallId) as LiveStall;
            const held = stall.status === "available" && stall.holdActive;
            const level = heat?.get(stall.id) ?? 0;
            return (
              <div
                key={object.id}
                title={[stall.code, stall.exhibitorName ?? (held ? `Held for ${stall.heldForName}` : null), stall.status !== "available" ? `${stall.status} ${timeAgo(stall.updatedAt)}` : "available", money(stall.price)].filter(Boolean).join(" · ")}
                className={cn(
                  "absolute flex flex-col items-center justify-center overflow-hidden rounded-md border-2 px-0.5 text-center",
                  mode === "status" && (held ? "border-warning bg-warning/10 border-dashed" : STALL_STATUS_CLASSES[stall.status]),
                  mode !== "status" && (pulseWaiting ? "border-border bg-card" : level === 0 ? "border-border bg-muted" : "border-destructive")
                )}
                style={{
                  left: toNumber(object.x),
                  top: toNumber(object.y),
                  width: toNumber(object.width),
                  height: toNumber(object.height),
                  zIndex: object.zIndex,
                  transform: toNumber(object.rotation) ? `rotate(${toNumber(object.rotation)}deg)` : undefined,
                  ...(mode !== "status" && level > 0 ? { backgroundColor: `hsl(var(--destructive) / ${level})` } : {}),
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

        <aside aria-label={mode === "pulse" ? "Visitor activity" : "Latest booking activity"} className="space-y-2 rounded-xl border border-border bg-card p-3">
          {mode === "pulse" && !leads.data ? (
            <>
              <h2 className="text-sm font-semibold">Visitor activity</h2>
              <p className="text-sm text-muted-foreground">The busiest and quiet stalls show here once visitor activity loads.</p>
            </>
          ) : mode === "pulse" ? (
            <>
              <h2 className="text-sm font-semibold">Busiest in the last hour</h2>
              {busiest.length === 0 ? (
                <p className="text-sm text-muted-foreground">No lead scans in the last hour.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {busiest.map(({ stall: s, pulse: p }) => (
                    <li key={s.id} className="py-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-medium">{s.code ?? s.id.slice(0, 6)}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">{p.last60} {p.last60 === 1 ? "scan" : "scans"}</span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{s.exhibitorName ?? "An exhibitor"} · {p.last15} in the last 15 min</p>
                    </li>
                  ))}
                </ul>
              )}
              <h2 className="pt-2 text-sm font-semibold">Quiet in the last hour</h2>
              {quiet.length === 0 ? (
                <p className="text-sm text-muted-foreground">Every booked stall has had a scan.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {quiet.map((s) => (
                    <li key={s.id} className="py-2 text-sm">
                      <span className="font-mono font-medium">{s.code ?? s.id.slice(0, 6)}</span>
                      <p className="truncate text-xs text-muted-foreground">{s.exhibitorName ?? "An exhibitor"} · no scans</p>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
          <>
          <h2 className="text-sm font-semibold">Latest activity</h2>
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
          </>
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

/** A count, with the colour its stalls have on the map, so the counts are also the map's legend. */
function Stat({ label, value, note, swatch }: { label: string; value: string; note: string; swatch?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        {swatch && <span aria-hidden="true" className={cn("h-3 w-3 shrink-0 rounded border", swatch)} />}
        {label}
      </p>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      <p className="truncate text-xs text-muted-foreground">{note}</p>
    </div>
  );
}
