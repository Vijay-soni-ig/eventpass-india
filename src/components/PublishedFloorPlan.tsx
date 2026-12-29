import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { STALL_LEGEND_SWATCH, STALL_STATUS_CLASSES, VISITOR_STALL_CLASSES } from "@/components/floorplan/stallStatusPalette";
import { siteOrigin } from "@/lib/nativeApp";
import { Building2, Check, Clock, Download, MapPin, Milestone, Play, Radio, Share2, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { PublicFloorPlan, PublicStallSummary } from '@/hooks/usePublicExhibitions';
import { ZoomableFloorPlanCanvas, type PlanFocus } from '@/components/floorplan/ZoomableFloorPlanCanvas';
import { HallView3D } from '@/components/floorplan/hallView3dSupport';
import {
  DEFAULT_VIEW,
  formatPrice,
  priceRange,
  stallSummary,
  stallVisual,
  distinctZones,
  stallMatchesFilters,
  toggleCompare,
  areaLabelFor,
  canShowNameOnStall,
  MAX_COMPARE,
  showEverything,
  type MapView,
} from '@/components/floorplan/floorPlanView';
import { FloorPlanViewControls } from '@/components/floorplan/FloorPlanViewControls';
import { FloorPlanElementsLayer } from '@/components/floorplan/FloorPlanElementShape';
import { ELEMENT_LAYER_Z_INDEX } from '@/components/floorplan/floorPlanElements';
import { StallExhibitorDetails } from "@/components/floorplan/StallExhibitorDetails";
import { StallFacilities } from "@/components/floorplan/StallFacilities";
import { StallLocationInsights } from "@/components/floorplan/StallLocationInsights";
import { StallCompare } from '@/components/floorplan/StallCompare';
import { StallDetailsCard } from '@/components/floorplan/StallDetailsCard';
import { BESIDE_MAP_ON_SHORT_SCREENS, keepMapClear, keepStallClear, PLAN_ATTRIBUTE, showMap, tooSmallToTap, VISITOR_CARD_ATTRIBUTE } from '@/components/floorplan/mapClear';
import { smoothScroll } from '@/lib/smoothScroll';
import { answerOnce, type FocusRequest } from '@/components/floorplan/focusRequest';
import { getStallPath } from '@/lib/publicUrls';
import { usePlanViewMode } from '@/components/floorplan/planViewMode';
import { StageCard } from '@/components/floorplan/StageCard';
import { useMinute } from '@/hooks/useMinute';
import type { ScheduleEntry } from '@/lib/scheduleTimeline';
import { entriesIn, stageProgramme } from '@/lib/stageSchedule';
import { MyRoutePanel } from '@/components/floorplan/MyRoutePanel';
import { usePlannedRoute } from '@/components/floorplan/usePlannedRoute';
import { hallNameOf } from '@/components/floorplan/hallPlaces';
import { useWayfinding } from '@/components/floorplan/useWayfinding';
import { WayfindingPanel, type Destination } from '@/components/floorplan/WayfindingPanel';
import { canUseWebGL } from '@/components/floorplan/hallView3dSupport';
import { useSellOutReplay } from '@/components/floorplan/useSellOutReplay';
import { useHere, writeHere } from '@/lib/hereOnMap';
import { MAX_ROUTE_STOPS, setVisited, toggleRouteStop, useMyRoute, useVisited, writeRoute } from '@/lib/myRoute';

interface PublishedFloorPlanProps {
  floorPlan: PublicFloorPlan;
  exhibitionTitle?: string;
  // Same contract as StallFloorPlan — see that component for the rationale:
  // stalls are never bought directly, only via apply -> approve -> select.
  onApply?: () => void;
  canApply?: boolean;
  applyPending?: boolean;
  /** Opens this stall, or shows another place on the plan by its id, and brings it into view (from the exhibitor directory or a link). `token` makes a repeat request count. */
  focusStall?: FocusRequest | null;
  /**
   * The visitor's hall map on the event page: who is where. Stalls show their exhibitor, not their status or price,
   * and there is nothing to filter, compare or apply for. The page draws the heading, above the hall tabs.
   */
  visitor?: boolean;
  /** Leave out the "Floor Plan" heading when the page already names the section. */
  hideTitle?: boolean;
  /** On the visitor's map, the exhibition whose "My route" is shown (the served plan does not carry it). */
  exhibitionId?: string;
  /** On the visitor's map, the event whose page this is, so a stall can be shared by link. */
  eventId?: string;
  /** On the visitor's map, the hall the visitor said they are in, when it is another one than this. */
  otherHall?: string | null;
  /** On the visitor's map, the event's schedule and its time zone: a stage named like a session's room can be tapped to see what is on. */
  schedule?: ScheduleEntry[];
  timeZone?: string | null;
  /** On the visitor's map, every stall drawn in any of the halls: a stop that is in none of them has left the map. */
  mappedStallIds?: ReadonlySet<string>;
  /** The organizer's preview: when each taken stall was taken (stall id → ISO time, null when unknown), for the sell-out replay. */
  sellOut?: ReadonlyMap<string, string | null>;
  /** Looks at the map are counted for the organizer; off where the organizer looks at it. */
  countViews?: boolean;
}

// Every stall opens its details; the fainter ones cannot be applied for.
const STATUS_STYLES = {
  ...STALL_STATUS_CLASSES,
  sold: 'bg-destructive/20 border-destructive/50 opacity-60 hover:opacity-100',
};
const NO_STOPS: string[] = [];
const NO_SCHEDULE: ScheduleEntry[] = [];
/** On the event page the details stick to the bottom of the screen where it is high enough, above a phone's ticket bar. */
const VISITOR_CARD =
  'scroll-mb-28 rounded-lg border border-border bg-card p-4 animate-in fade-in slide-in-from-bottom-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring roomy:sticky roomy:bottom-20 roomy:z-20 roomy:max-h-[46svh] lg:roomy:max-h-[50svh] roomy:overflow-y-auto roomy:shadow-lg lg:roomy:bottom-4';
/** A panel that stays on top of the full-screen hall map, at the bottom, while it matters. */
const FULL_SCREEN_CARD =
  'group-data-[full=true]/map:sticky group-data-[full=true]/map:bottom-0 group-data-[full=true]/map:z-20 group-data-[full=true]/map:max-h-[50dvh] group-data-[full=true]/map:overflow-y-auto group-data-[full=true]/map:shadow-lg sm:group-data-[full=true]/map:max-h-[min(70dvh,calc(100dvh-11rem))] sm:group-data-[full=true]/map:max-w-sm';

function toNumber(value: string | number): number {
  return typeof value === 'number' ? value : Number(value);
}

function stallAriaLabel(stall: PublicStallSummary, isAvailable: boolean): string {
  const parts = [
    `Stall ${stall.code ?? stall.id.slice(0, 6)}`,
    stall.stallType,
    stall.status,
    isAvailable ? formatPrice(stall.price) : null,
  ].filter((part): part is string => Boolean(part));
  return parts.join(', ');
}

export default function PublishedFloorPlan({ floorPlan, exhibitionTitle, onApply, canApply, applyPending, focusStall, visitor = false, hideTitle = false, exhibitionId, eventId, otherHall = null, schedule = NO_SCHEDULE, timeZone, mappedStallIds, sellOut, countViews = true }: PublishedFloorPlanProps) {
  const [selectedStall, setSelectedStall] = useState<PublicStallSummary | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const detailsRef = useRef<HTMLElement | null>(null);
  const mapRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const [view, setView] = useState<MapView>(DEFAULT_VIEW);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [focus, setFocus] = useState<PlanFocus | null>(null);
  // Stages with sessions, by element id. One set of details at a time: a stall opened takes the stage's place.
  const stageEntries = useMemo(() => {
    const stages = new Map<string, ScheduleEntry[]>();
    if (visitor && schedule.length > 0) {
      for (const element of floorPlan.elements ?? []) {
        const entries = element.type === 'stage' ? entriesIn(schedule, element.label) : [];
        if (entries.length > 0) stages.set(element.id, entries);
      }
    }
    return stages;
  }, [visitor, schedule, floorPlan]);
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  if (selectedStall && selectedStageId) setSelectedStageId(null);
  const selectedStage = selectedStageId && stageEntries.has(selectedStageId) ? floorPlan.elements?.find((e) => e.id === selectedStageId) ?? null : null;
  const minute = useMinute(stageEntries.size > 0);
  const programmes = useMemo(() => new Map([...stageEntries].map(([id, entries]) => [id, stageProgramme(entries, minute, timeZone)])), [stageEntries, minute, timeZone]);
  const openStage = (id: string, byKeyboard = false) => {
    toCard.current = byKeyboard;
    setSelectedStall(null);
    setSelectedStageId(id);
  };
  // Compared by what they say: the 3D hall is drawn again when a sign changes, not every minute.
  const signTexts = JSON.stringify([...programmes].map(([id, { now, next }]) => [id, now[0] ? `Now: ${now[0].title}` : next ? `Next: ${next.title}` : null]));
  const stages3d = useMemo(() => {
    const signs = new Map(JSON.parse(signTexts) as Array<[string, string | null]>);
    return signs.size > 0 ? { signs, selectedId: selectedStageId, onSelect: openStage } : null;
  }, [signTexts, selectedStageId]);
  // The visitor's own route through the hall, kept in this browser.
  const routeKey = visitor ? exhibitionId ?? null : null;
  const routeIds = useMyRoute(routeKey);
  const visitedIds = useVisited(routeKey);
  const { onMap, gone } = useMemo(() => {
    const drawn = (id: string) => !mappedStallIds || mappedStallIds.has(id);
    return { onMap: routeIds.filter(drawn), gone: routeIds.filter((id) => !drawn(id)) };
  }, [routeIds, mappedStallIds]);
  const toVisit = useMemo(() => onMap.filter((id) => !visitedIds.includes(id)), [onMap, visitedIds]);
  // Where the visitor was before ticking a stop, for when the tick was a mistake.
  const beforeTick = useRef(new Map<string, string>());
  // Where the visitor said they are, and what they asked the way to from there.
  const hereId = useHere(routeKey);
  const [destination, setDestination] = useState<Destination | null>(null);
  const wantedIds = useMemo(() => {
    if (!destination) return NO_STOPS;
    if ('placeId' in destination) return [destination.placeId];
    return (floorPlan.elements ?? []).filter((e) => e.type === destination.nearest).map((e) => e.id);
  }, [destination, floorPlan]);
  const wayfinding = useWayfinding(floorPlan, !!routeKey, hereId, wantedIds);
  // Standing at the place already is no way to draw: the route keeps the map then.
  const directions = wayfinding?.directions && wayfinding.directions.points.length > 1 ? wayfinding.directions : null;
  const wayRef = useRef<HTMLElement | null>(null);
  const planned = usePlannedRoute(floorPlan, visitor ? toVisit : NO_STOPS, wayfinding?.here?.place ?? null);
  // One line at a time on the map: the way asked for, else the route.
  const line = directions?.canvasPoints ?? planned?.canvasPoints ?? [];
  const goalId = wayfinding?.directions?.place.id ?? null;
  const viewMode = usePlanViewMode();
  const [walking, setWalking] = useState(false);
  // Not 0 while a walk follows the line on the map; a new number starts it over.
  const [touring, setTouring] = useState(0);
  const changeWalking = (next: boolean) => {
    setWalking(next);
    // The open details would lie over the aisles.
    if (next && visitor) setSelectedStall(null);
    if (!next) setTouring(0);
  };
  const replay = useSellOutReplay(floorPlan, sellOut, `${exhibitionTitle ? `${exhibitionTitle} · ` : ''}${hallNameOf(floorPlan)}`);
  const startReplay = (withVideo: boolean) => {
    changeWalking(false);
    setSelectedStall(null);
    viewMode.show('3d');
    replay.play(withVideo);
  };
  const walkLine = () => {
    setTouring((n) => n + 1);
    viewMode.show('3d');
    setWalking(true);
  };

  const showWay = (next: Destination | null) => {
    showStart.current = !!next;
    setDestination(next);
    changeWalking(false);
    // Clear, and in full screen the "nearest" buttons, go away once pressed: keep a keyboard user in the panel.
    window.requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (!focused || focused === document.body || focused.getClientRects().length === 0) wayRef.current?.focus({ preventScroll: true });
    });
  };
  const directionsTo = (place: { id: string }) => {
    showWay({ placeId: place.id });
    // The button pressed goes away with the details; the steps take their place.
    setSelectedStall(null);
    setSelectedStageId(null);
    window.requestAnimationFrame(() => {
      wayRef.current?.focus({ preventScroll: true });
      if (!wayRef.current?.closest('[data-full="true"]')) wayRef.current?.scrollIntoView({ block: 'nearest', behavior: smoothScroll() });
    });
  };

  const shareStall = async (stall: PublicStallSummary) => {
    if (!eventId) return;
    const url = `${siteOrigin()}${getStallPath(eventId, stall.id)}`;
    const title = `${stall.exhibitor?.name ?? 'Stall'} · Stall ${stall.code ?? stall.id.slice(0, 6)}`;
    if (navigator.share) {
      // Rejects when the person closes the share sheet; nothing to do then.
      await navigator.share({ title, url }).catch(() => undefined);
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Stall link copied');
    } catch {
      toast.error('Could not copy the link');
    }
  };

  const closeDetails = (byKeyboard: boolean) => {
    // The button that was pressed goes away with the details, so a keyboard user is put back on the stall (or the 2D / 3D switch).
    const find = (selector: string) => rootRef.current?.querySelector<HTMLElement>(selector);
    const back = byKeyboard && selectedStall ? find(`[data-stall-id="${CSS.escape(selectedStall.id)}"]`) ?? find('[data-place-jump]') ?? find('[aria-label="Show the plan as"] [aria-pressed="true"]') : null;
    setSelectedStall(null);
    back?.focus({ preventScroll: true });
  };
  const closeStage = (byKeyboard: boolean) => {
    const find = (selector: string) => rootRef.current?.querySelector<HTMLElement>(selector);
    const back = byKeyboard && selectedStageId ? find(`[data-stage-id="${CSS.escape(selectedStageId)}"]`) ?? find('[data-place-jump]') ?? find('[aria-label="Show the plan as"] [aria-pressed="true"]') : null;
    setSelectedStageId(null);
    back?.focus({ preventScroll: true });
  };

  // Where the 3D picture was last pressed, on the screen; forgotten when a stall is asked for in another way.
  const pressedAt = useRef<number | undefined>(undefined);
  // The visitor's details stick to the bottom of the screen: the page scrolls when they would cover the stall itself.
  useEffect(() => {
    if (!selectedStall && !selectedStage) return;
    // The observer calls this at once, and again when the map gets taller as it moves in on the stall, which pushes the
    // details down. Not for long: a map that is resized later must not pull the page back here.
    const at = pressedAt.current;
    pressedAt.current = undefined;
    const scrolledAt = window.scrollY;
    const observer = new ResizeObserver(() =>
      keepStallClear(rootRef.current?.closest<HTMLElement>('#hall-map') ?? rootRef.current, { pressedAt: at === undefined ? undefined : at + scrolledAt - window.scrollY })
    );
    if (mapRef.current) observer.observe(mapRef.current);
    const settled = setTimeout(() => observer.disconnect(), 500);
    return () => {
      clearTimeout(settled);
      observer.disconnect();
    };
  }, [selectedStall, selectedStage]);

  // Everywhere else they stay on top of the bottom of the screen, and the map moves up when they would cover it.
  const selectedId = selectedStall?.id;
  useEffect(() => {
    if (selectedId) keepMapClear(mapRef.current, cardRef.current);
  }, [selectedId]);
  // Opened with the keyboard: the details come after every other stall on the map, so the focus goes to them.
  const toCard = useRef(false);
  const focusToken = visitor ? undefined : focus?.token;
  useEffect(() => {
    if (focusToken) showMap(mapRef.current, cardRef.current);
  }, [focusToken]);
  useEffect(() => {
    if (toCard.current) (cardRef.current ?? detailsRef.current)?.focus({ preventScroll: true });
    toCard.current = false;
  }, [selectedStall, selectedStageId, focus?.token]);
  // The same function every time: a new one would draw the whole 3D hall again.
  const canSelect = useCallback((stall: PublicStallSummary) => !visitor || !!stall.exhibitor, [visitor]);

  const canvasWidth = toNumber(floorPlan.canvasWidth);
  const canvasHeight = toNumber(floorPlan.canvasHeight);
  const pinSize = Math.max(24, Math.min(canvasWidth, canvasHeight) / 18);

  const stalls = floorPlan.objects.map((o) => o.stall);
  const availableCount = stalls.filter((s) => s.status === 'available').length;
  const reservedCount = stalls.filter((s) => s.status === 'reserved').length;
  const soldCount = stalls.filter((s) => s.status === 'sold').length;
  const range = priceRange(stalls);
  const zones = distinctZones(stalls);
  const shownCount = stalls.filter((s) => stallMatchesFilters(s, view)).length;

  // A "find on map" request from the exhibitor directory: clear filters that could hide the stall, open it, centre on it.
  useEffect(() => {
    if (!focusStall) return;
    const stallObject = floorPlan.objects.find((o) => o.stallId === focusStall.stallId);
    const object = stallObject ?? floorPlan.elements?.find((e) => e.id === focusStall.stallId);
    if (!object || !answerOnce(focusStall)) return;
    toCard.current = !!focusStall.byKeyboard;
    pressedAt.current = undefined;
    setView(showEverything);
    setSelectedStall(stallObject?.stall ?? null);
    setFocus({ x: toNumber(object.x) + toNumber(object.width) / 2, y: toNumber(object.y) + toNumber(object.height) / 2, size: Math.min(toNumber(object.width), toNumber(object.height)), token: focusStall.token });
    // Only a new request is a new focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusStall?.token]);
  // A new way starts where the visitor is, which may be off the zoomed-in 2D map; the 3D hall shows it whole.
  // Only when asked for from the panel, so fresh plan data never pulls the map back from where it was moved to.
  const showStart = useRef(false);
  useEffect(() => {
    if (!showStart.current) return;
    showStart.current = false;
    const start = directions?.canvasPoints[0] ?? wayfinding?.here?.canvas;
    if (start && viewMode.mode === '2d') setFocus({ ...start, token: Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destination, hereId]);
  const planned3d = useMemo(() => {
    const stallIds = planned?.stops.map((stall) => stall.id) ?? [];
    if (directions) return { points: directions.points, stallIds: [...stallIds, directions.place.id] };
    return planned ? { points: planned.route.points, stallIds } : null;
  }, [planned, directions]);
  const compared = compareIds.map((id) => stalls.find((s) => s.id === id)).filter((s): s is PublicStallSummary => !!s);
  const overview = floorPlan.objects.map((o) => ({
    x: toNumber(o.x),
    y: toNumber(o.y),
    width: toNumber(o.width),
    height: toNumber(o.height),
    emphasis: o.stall.status === "available" && stallMatchesFilters(o.stall, view),
  }));

  // Enter in the search box with an exact stall code: open that stall and bring it into view, past filters that hide it.
  const jumpTo = (stall: PublicStallSummary) => {
    const object = floorPlan.objects.find((o) => o.stallId === stall.id);
    if (!object) return;
    if (!stallMatchesFilters(stall, view)) setView(showEverything);
    setSelectedStall(stall);
    setFocus({ x: toNumber(object.x) + toNumber(object.width) / 2, y: toNumber(object.y) + toNumber(object.height) / 2, size: Math.min(toNumber(object.width), toNumber(object.height)), token: Date.now() });
  };

  // Chosen by its name instead of pressed in the picture: the camera goes there too. (One function, as with canSelect.)
  const jumpRef = useRef(jumpTo);
  jumpRef.current = jumpTo;
  const openIn3d = useCallback((stall: PublicStallSummary, byName?: boolean) => {
    if (!byName) return setSelectedStall(stall);
    toCard.current = true;
    pressedAt.current = undefined;
    jumpRef.current(stall);
  }, []);

  // A stall that the new filters hide can no longer stay selected.
  useEffect(() => {
    setSelectedStall((current) => (current && !stallMatchesFilters(current, view) ? null : current));
  }, [view]);

  return (
    <TooltipProvider>
      <div ref={rootRef} className="space-y-6">
        {!visitor && <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          {!hideTitle && <div>
            <h2 className="text-xl font-semibold text-foreground">Floor Plan</h2>
            {exhibitionTitle && <p className="text-sm text-muted-foreground">{exhibitionTitle}</p>}
          </div>}
          <div className="flex flex-wrap gap-4">
            <div className="flex items-center gap-2">
              <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.available}`} />
              <span className="text-sm text-muted-foreground">Available ({availableCount})</span>
            </div>
            <div className="flex items-center gap-2">
              <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.reserved}`} />
              <span className="text-sm text-muted-foreground">Reserved ({reservedCount})</span>
            </div>
            <div className="flex items-center gap-2">
              <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.sold}`} />
              <span className="text-sm text-muted-foreground">Sold ({soldCount})</span>
            </div>
          </div>
        </div>}

        {!visitor && <FloorPlanViewControls stalls={stalls} view={view} onChange={setView} shownCount={shownCount} onJump={jumpTo} />}

        {replay.available && canUseWebGL() && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 md:h-8" onClick={() => (replay.playing ? replay.stop() : startReplay(false))}>
              {replay.playing ? <Square className="w-3.5 h-3.5 mr-1" /> : <Play className="w-3.5 h-3.5 mr-1" />}
              {replay.playing ? "Stop replay" : "Replay the sell-out"}
            </Button>
            {replay.videoSupported && (
              <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 md:h-8" disabled={replay.playing} onClick={() => startReplay(true)}>
                <Download className="w-3.5 h-3.5 mr-1" />
                Download video
              </Button>
            )}
            <p className="text-sm text-muted-foreground tabular-nums">
              {replay.caption ? `${replay.recording ? "Recording · " : ""}${replay.caption}` : "Watch the stalls fill up in the order they were booked."}
            </p>
            {replay.error && <p role="alert" className="text-sm text-destructive">{replay.error}</p>}
          </div>
        )}

        {/* Clear of what stays at the top: the site header on public pages, nothing inside the organizer's dashboard. */}
        <div ref={mapRef} {...{ [PLAN_ATTRIBUTE]: "" }} onPointerUpCapture={(e) => (pressedAt.current = e.clientY)} className={cn(visitor || canApply !== undefined ? "scroll-mt-32 short:scroll-mt-4" : "scroll-mt-4", selectedStall && !visitor && BESIDE_MAP_ON_SHORT_SCREENS)}>
        <ZoomableFloorPlanCanvas canvasWidth={canvasWidth} canvasHeight={canvasHeight} backgroundUrl={floorPlan.backgroundUrl}
          background={{ opacity: floorPlan.backgroundOpacity, brightness: floorPlan.backgroundBrightness, fit: floorPlan.backgroundFit }}
          overview={overview}
          focus={focus}
          frame={visitor ? 'tall' : 'over-card'}
          covered={visitor && !!(selectedStall || selectedStage)}
          viewMode={viewMode.mode}
          onViewModeChange={viewMode.choose}
          countViewsOf={countViews ? floorPlan.id : undefined}
          walking={walking}
          onWalkingChange={changeWalking}
          view3d={({ resetToken, focus: focus3d, walk, onLost }) => (
            <HallView3D
              floorPlan={floorPlan}
              view={view}
              visitor={visitor}
              selectedStallId={selectedStall?.id ?? null}
              canSelect={canSelect}
              onSelectStall={openIn3d}
              stages={stages3d}
              resetToken={resetToken}
              focus={focus3d}
              walk={walk}
              onLost={onLost}
              plannedRoute={planned3d}
              here={wayfinding?.here?.at ?? null}
              tourRoute={touring}
              replay={replay.replay}
            />
          )}
        >
          <FloorPlanElementsLayer elements={floorPlan.elements ?? []} />
          {(floorPlan.elements ?? []).map((element) => {
            const programme = programmes.get(element.id);
            if (!programme) return null;
            const [on] = programme.now;
            return (
              // Over the stage drawn below it, which carries the name.
              <button
                key={element.id}
                type="button"
                data-stage-id={element.id}
                aria-pressed={selectedStageId === element.id}
                aria-label={`${element.label?.trim()}, stage. ${on ? `Happening now: ${on.title}` : programme.next ? `Up next: ${programme.next.title}` : 'Nothing more is planned'}`}
                onClick={(e) => openStage(element.id, e.detail === 0)}
                className={cn(
                  'absolute flex items-end justify-center rounded-md border-2 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  selectedStageId === element.id ? 'border-primary bg-primary/20' : 'border-primary/60',
                )}
                style={{
                  left: toNumber(element.x),
                  top: toNumber(element.y),
                  width: toNumber(element.width),
                  height: toNumber(element.height),
                  zIndex: ELEMENT_LAYER_Z_INDEX + 2,
                  transform: toNumber(element.rotation) ? `rotate(${toNumber(element.rotation)}deg)` : undefined,
                }}
              >
                <span aria-hidden="true" className="absolute -left-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  {on ? <Radio className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                </span>
              </button>
            );
          })}
          {line.length > 1 && (
            // The walk through the aisles, under the stalls and above the plan's printed elements.
            <svg aria-hidden className="pointer-events-none absolute inset-0 overflow-visible" width={canvasWidth} height={canvasHeight} style={{ zIndex: ELEMENT_LAYER_Z_INDEX + 1 }}>
              <polyline
                points={line.map((p) => `${p.x},${p.y}`).join(' ')}
                className="fill-none stroke-primary"
                strokeWidth={Math.max(2, Math.min(canvasWidth, canvasHeight) / 200)}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
          {floorPlan.objects.map((object) => {
            const stall = object.stall;
            const isAvailable = !visitor && stall.status === 'available';
            const visible = visitor || stallMatchesFilters(stall, view);
            const pv = visitor ? null : stallVisual(stall, view, range, zones);
            return (
              <Tooltip key={object.id}>
                <TooltipTrigger asChild>
                  <button
                    data-stall-id={stall.id}
                    className={cn(
                      'absolute border-2 rounded-md flex items-center justify-center transition-colors',
                      visitor ? (stall.exhibitor ? VISITOR_STALL_CLASSES.occupied : VISITOR_STALL_CLASSES.empty) : pv ? pv.className : STATUS_STYLES[stall.status],
                      !visible && 'opacity-20 pointer-events-none',
                      goalId === stall.id && 'ring-2 ring-primary',
                      selectedStall?.id === stall.id && 'ring-2 ring-primary ring-offset-2 ring-offset-background'
                    )}
                    style={{
                      left: toNumber(object.x),
                      top: toNumber(object.y),
                      width: toNumber(object.width),
                      height: toNumber(object.height),
                      zIndex: object.zIndex,
                      transform: toNumber(object.rotation) ? `rotate(${toNumber(object.rotation)}deg)` : undefined,
                      ...pv?.style,
                    }}
                    onClick={(e) => {
                      toCard.current = e.detail === 0;
                      if (tooSmallToTap(e.currentTarget)) jumpTo(stall);
                      else setSelectedStall(stall);
                    }}
                    disabled={!canSelect(stall) || !visible}
                    aria-label={
                      visitor
                        ? `Stall ${stall.code ?? stall.id.slice(0, 6)}${stall.exhibitor ? `, ${stall.exhibitor.name}` : ""}${planned?.numberOf.has(stall.id) ? `, stop ${planned.numberOf.get(stall.id)} on my route` : visitedIds.includes(stall.id) ? ", visited" : ""}`
                        : stallAriaLabel(stall, isAvailable)
                    }
                    aria-pressed={selectedStall?.id === stall.id}
                  >
                    {planned?.numberOf.has(stall.id) && (
                      <span className="absolute -left-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground" aria-hidden="true">
                        {planned.numberOf.get(stall.id)}
                      </span>
                    )}
                    {visitedIds.includes(stall.id) && (
                      <span className="absolute -left-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-success-ink text-card" aria-hidden="true">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                    {object.labelVisible && (
                      <span className="flex min-w-0 flex-col items-center px-1 leading-tight">
                        <span className="text-xs font-medium text-foreground truncate max-w-full">{stall.code ?? stall.stallType}</span>{' '}
                        {canShowNameOnStall(toNumber(object.width), toNumber(object.height), stall.exhibitor?.name) && (
                          <span className="text-xs text-foreground/80 line-clamp-2 break-words text-center max-w-full">{stall.exhibitor?.name}</span>
                        )}
                      </span>
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  <div className="text-sm">
                    <p className="font-medium">Stall {stall.code ?? stall.id.slice(0, 6)}</p>
                    {!visitor && <p className="text-muted-foreground capitalize">{stall.stallType} • {stall.status}</p>}
                    {stall.exhibitor && <p className="font-medium">{stall.exhibitor.name}</p>}
                    {isAvailable && <p className="text-primary font-medium">{formatPrice(stall.price)}</p>}
                  </div>
                </TooltipContent>
              </Tooltip>
            );
          })}
          {wayfinding?.here && (
            // The point of the pin is on the spot, over the stalls. The panel below says the same in words.
            <MapPin
              aria-hidden="true"
              data-testid="you-are-here"
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-full fill-primary stroke-primary-foreground"
              style={{ left: wayfinding.here.canvas.x, top: wayfinding.here.canvas.y, width: pinSize, height: pinSize, zIndex: 100001 }}
            />
          )}
        </ZoomableFloorPlanCanvas>
        </div>

        {selectedStage && routeKey && (
          <section ref={detailsRef} tabIndex={-1} aria-label={`${selectedStage.label?.trim() ?? 'Stage'} details`} {...{ [VISITOR_CARD_ATTRIBUTE]: "" }} className={cn(VISITOR_CARD, FULL_SCREEN_CARD)}>
            <StageCard
              name={selectedStage.label?.trim() ?? 'Stage'}
              programme={programmes.get(selectedStage.id)!}
              here={hereId === selectedStage.id}
              onHere={() => writeHere(routeKey, hereId === selectedStage.id ? '' : selectedStage.id)}
              onDirections={() => directionsTo(selectedStage)}
              onClose={closeStage}
            />
          </section>
        )}

        {selectedStall && visitor && (
          // In full screen the details stay on top of the map, at the bottom, instead of below it. From
          // landscape phones up they take the left corner, clear of the zoom buttons and overview on the right.
          <section ref={detailsRef} tabIndex={-1} aria-label={`Stall ${selectedStall.code ?? selectedStall.id.slice(0, 6)} details`} {...{ [VISITOR_CARD_ATTRIBUTE]: "" }} className={cn(VISITOR_CARD, FULL_SCREEN_CARD)}>
            <div className="flex items-start justify-between">
              <div className="min-w-0">
                <h4 className="font-semibold text-foreground">Stall {selectedStall.code ?? selectedStall.id.slice(0, 6)}</h4>
                {!selectedStall.exhibitor && <p className="text-sm text-muted-foreground">No exhibitor here yet.</p>}
                {areaLabelFor(floorPlan, selectedStall.id) && (
                  <p className="text-xs text-muted-foreground">About {areaLabelFor(floorPlan, selectedStall.id)}</p>
                )}
                {selectedStall.exhibitor && <StallExhibitorDetails exhibitor={selectedStall.exhibitor} />}
              </div>
              <Button type="button" size="icon" variant="ghost" className="-mr-2 -mt-2 shrink-0" aria-label="Close stall details" onClick={(e) => closeDetails(e.detail === 0)}>
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            {routeKey && (
              <div className="mt-4 grid grid-cols-2 gap-2">
                <Button type="button" className="gap-2 px-2" onClick={() => directionsTo(selectedStall)}>
                  <Milestone className="h-4 w-4" aria-hidden="true" />
                  Directions
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="gap-2 px-2"
                  aria-pressed={hereId === selectedStall.id}
                  onClick={() => writeHere(routeKey, hereId === selectedStall.id ? '' : selectedStall.id)}
                >
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  {hereId === selectedStall.id ? 'You are here' : 'I am here'}
                </Button>
              </div>
            )}
            {selectedStall.exhibitor && (
              <div className={cn("flex gap-2", routeKey ? "mt-2" : "mt-4")}>
              {routeKey && <Button
                type="button"
                variant="outline"
                className="min-w-0 flex-1 px-2"
                aria-pressed={routeIds.includes(selectedStall.id)}
                disabled={!routeIds.includes(selectedStall.id) && routeIds.length >= MAX_ROUTE_STOPS}
                onClick={() => toggleRouteStop(routeKey, selectedStall.id)}
              >
                {routeIds.includes(selectedStall.id)
                  ? "Remove from my route"
                  : routeIds.length >= MAX_ROUTE_STOPS
                    ? `${MAX_ROUTE_STOPS} stops already`
                    : "Add to my route"}
              </Button>}
              {eventId && (
                <Button type="button" variant="outline" className={cn("gap-2 px-4", !routeKey && "flex-1")} aria-label="Share this stall" onClick={() => void shareStall(selectedStall)}>
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  Share
                </Button>
              )}
              </div>
            )}
          </section>
        )}

        {routeKey && wayfinding && (
          <WayfindingPanel
            ref={wayRef}
            wayfinding={wayfinding}
            hereId={hereId}
            onHereChange={(placeId) => {
              showStart.current = placeId !== hereId;
              writeHere(routeKey, placeId);
            }}
            otherHall={otherHall}
            destination={destination}
            onDestinationChange={showWay}
            onWalk={canUseWebGL() ? walkLine : undefined}
            // In full screen the steps stay on top of the map like a stall's details, which take their place while open.
            className={cn(destination && (selectedStall || selectedStage ? 'group-data-[full=true]/map:hidden' : FULL_SCREEN_CARD))}
          />
        )}

        {routeKey && (
          <MyRoutePanel
            planned={planned}
            visited={visitedIds.flatMap((id) => floorPlan.objects.find((o) => o.stallId === id)?.stall ?? [])}
            elsewhere={planned?.elsewhere ?? toVisit.length}
            progress={{ done: onMap.length - toVisit.length, total: onMap.length }}
            gone={gone}
            onVisitedChange={(stallId, visited) => {
              setVisited(routeKey, stallId, visited);
              if (!visited) {
                const before = beforeTick.current.get(stallId);
                if (before !== undefined && hereId === stallId) writeHere(routeKey, before);
                return;
              }
              // Ticked at the stall: the walk to the rest starts there, and nothing leads back to a stop that is done.
              if (hereId !== stallId) beforeTick.current.set(stallId, hereId);
              writeHere(routeKey, stallId);
              if (destination && 'placeId' in destination && (destination.placeId === stallId || visitedIds.includes(destination.placeId))) setDestination(null);
            }}
            onDirections={directionsTo}
            onRemove={(stallIds) => writeRoute(routeKey, routeIds.filter((id) => !stallIds.includes(id)))}
            onClear={() => writeRoute(routeKey, [])}
            onWalk={canUseWebGL() && !directions ? walkLine : undefined}
          />
        )}

        {!visitor && <StallCompare
          stalls={compared}
          areaOf={(stall) => areaLabelFor(floorPlan, stall.id)}
          onRemove={(id) => setCompareIds((ids) => ids.filter((x) => x !== id))}
          onClear={() => setCompareIds([])}
        />}

        {selectedStall && !visitor && (
          <StallDetailsCard
            ref={cardRef}
            title={`Stall ${selectedStall.code ?? selectedStall.id.slice(0, 6)}`}
            price={selectedStall.status === 'available' ? formatPrice(selectedStall.price) : null}
            priceNote="per event"
            onClose={closeDetails}
            summary={
              <>
                <p className="text-sm text-muted-foreground">{stallSummary(selectedStall, areaLabelFor(floorPlan, selectedStall.id))}</p>
                {selectedStall.exhibitor ? (
                  <p className="text-sm font-medium text-foreground">{selectedStall.exhibitor.name}</p>
                ) : selectedStall.status !== 'available' ? (
                  <p className="text-sm font-medium text-foreground">{selectedStall.status === 'sold' ? 'Sold' : 'Reserved'}</p>
                ) : null}
              </>
            }
            details={
              <>
                <StallFacilities stall={selectedStall} />
                <StallLocationInsights floorPlan={floorPlan} stallId={selectedStall.id} />
              </>
            }
            primary={
              selectedStall.status !== 'available' ? null : onApply ? (
                <div>
                  <Button className="h-11 w-full gap-2" onClick={onApply} disabled={applyPending}>
                    <Building2 className="w-4 h-4" />
                    {applyPending ? 'Applying...' : 'Apply to exhibit'}
                  </Button>
                  <p className="mt-1 text-center text-xs text-muted-foreground">Once the organizer approves you, you choose a stall (this one or another) and pay.</p>
                </div>
              ) : canApply !== undefined ? (
                // canApply is only ever passed by the public "apply to exhibit" flow. The organizer's own read-only
                // preview passes neither prop, so there is no application to mention there.
                <p className="text-sm text-muted-foreground">
                  {canApply === false
                    ? 'Stalls are allocated to approved exhibitors through the application process.'
                    : 'You already have an application for this exhibition — track its status from My bookings.'}
                </p>
              ) : null
            }
            secondary={
              selectedStall.status === 'available' && (
                <Button
                  type="button"
                  variant="outline"
                  className="min-w-0 flex-1 px-2"
                  aria-pressed={compareIds.includes(selectedStall.id)}
                  disabled={!compareIds.includes(selectedStall.id) && compareIds.length >= MAX_COMPARE}
                  onClick={() => setCompareIds((ids) => toggleCompare(ids, selectedStall.id))}
                >
                  {compareIds.includes(selectedStall.id)
                    ? 'Comparing'
                    : compareIds.length >= MAX_COMPARE
                      ? `Comparing ${MAX_COMPARE} already`
                      : 'Compare'}
                </Button>
              )
            }
          />
        )}
      </div>
    </TooltipProvider>
  );
}
