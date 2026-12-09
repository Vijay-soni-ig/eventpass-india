import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/apiClient";
import { cn } from "@/lib/utils";
import type { Building } from "./Hierarchy";

export interface MapObject {
  id: string; type: string; label: string | null; spaceId: string | null; zoneId: string | null; entranceId: string | null;
  x: number; y: number; width: number; height: number; rotation: number; isVisible: boolean;
}
interface MapData { id: string; name: string; status: string; backgroundUrl: string | null; canvasWidth: number; canvasHeight: number; objects: MapObject[] }

const OBJECT_TYPES = ["entrance", "zone", "space", "facility", "seating", "parking", "custom"] as const;
const typeStyle: Record<string, string> = {
  entrance: "fill-destructive/20 stroke-destructive",
  zone: "fill-primary/10 stroke-primary",
  space: "fill-primary/25 stroke-primary",
  facility: "fill-accent stroke-border",
  seating: "fill-secondary stroke-border",
  parking: "fill-muted stroke-border",
  custom: "fill-muted stroke-foreground",
};
const NONE = "none";
const num = (v: unknown) => Number(v);
const round = (n: number) => Math.round(n * 100) / 100;
const normalize = (o: Record<string, unknown>): MapObject => ({ ...(o as unknown as MapObject), x: num(o.x), y: num(o.y), width: num(o.width), height: num(o.height), rotation: num(o.rotation) });

interface Props { mapId: string; venueId: string; buildings: Building[]; canManage: boolean; onClose: () => void }

/** Lays objects (zones, spaces, entrances, facilities…) out on a venue map. Drag a shape to move it; the form below sets exact values. Only draft maps can be edited. */
export function MapEditor({ mapId, venueId, buildings, canManage, onClose }: Props) {
  const [map, setMap] = useState<MapData | null>(null);
  const [failed, setFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [entrances, setEntrances] = useState<Array<{ id: string; name: string }>>([]);
  const [draft, setDraft] = useState<MapObject | null>(null);
  const [busy, setBusy] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number; moved: boolean } | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [{ map: m }, ent] = await Promise.all([
        api.get<{ map: Record<string, unknown> & { objects: Record<string, unknown>[] } }>(`/api/venue-maps/maps/${mapId}`),
        api.get<{ entrances: Array<{ id: string; name: string }> }>(`/api/venue-entrances/venues/${venueId}/entrances`),
      ]);
      setMap({ ...(m as unknown as MapData), canvasWidth: num(m.canvasWidth), canvasHeight: num(m.canvasHeight), objects: m.objects.map(normalize) });
      setEntrances(ent.entrances);
    } catch {
      setFailed(true);
    }
  }, [mapId, venueId]);
  useEffect(() => { void load(); }, [load]);

  const editable = canManage && map?.status === "draft";
  const selected = map?.objects.find((o) => o.id === selectedId) ?? null;
  useEffect(() => { setDraft(selected ? { ...selected } : null); }, [selected]);

  const zones = useMemo(() => buildings.flatMap((b) => b.floors.flatMap((f) => f.zones.filter((z) => z.status !== "archived").map((z) => ({ id: z.id, name: `${b.name} / ${f.name} / ${z.name}` })))), [buildings]);
  const spaces = useMemo(() => buildings.flatMap((b) => b.floors.flatMap((f) => f.zones.flatMap((z) => z.spaces.filter((s) => s.status !== "archived").map((s) => ({ id: s.id, name: `${f.name} / ${z.name} / ${s.name}` }))))), [buildings]);

  const patchLocal = (id: string, change: Partial<MapObject>) => setMap((m) => (m ? { ...m, objects: m.objects.map((o) => (o.id === id ? { ...o, ...change } : o)) } : m));

  const point = (e: React.PointerEvent) => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return { x: 0, y: 0 };
    const p = svg.createSVGPoint();
    p.x = e.clientX; p.y = e.clientY;
    const t = p.matrixTransform(ctm.inverse());
    return { x: t.x, y: t.y };
  };

  const startDrag = (e: React.PointerEvent, o: MapObject) => {
    setSelectedId(o.id);
    if (!editable) return;
    const p = point(e);
    drag.current = { id: o.id, dx: p.x - o.x, dy: p.y - o.y, moved: false };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const moveDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !map) return;
    const p = point(e);
    d.moved = true;
    patchLocal(d.id, { x: round(Math.max(0, Math.min(map.canvasWidth, p.x - d.dx))), y: round(Math.max(0, Math.min(map.canvasHeight, p.y - d.dy))) });
  };
  const endDrag = async () => {
    const d = drag.current;
    drag.current = null;
    const o = map?.objects.find((x) => x.id === d?.id);
    if (!d || !d.moved || !o) return;
    try { await api.patch(`/api/venue-maps/objects/${o.id}`, { x: o.x, y: o.y }); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not move the shape"); await load(); }
  };

  const addObject = async (type: string) => {
    if (!map) return;
    setBusy(true);
    try {
      const { object } = await api.post<{ object: Record<string, unknown> }>(`/api/venue-maps/maps/${map.id}/objects`, { type, label: type.charAt(0).toUpperCase() + type.slice(1), x: 20, y: 20, width: Math.min(200, map.canvasWidth / 4), height: Math.min(120, map.canvasHeight / 4) });
      await load();
      setSelectedId(String(object.id));
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not add the shape"); }
    finally { setBusy(false); }
  };

  const saveObject = async () => {
    if (!draft || !map) return;
    if (![draft.x, draft.y, draft.rotation].every(Number.isFinite) || !(draft.width > 0) || !(draft.height > 0)) { toast.error("Position, size and rotation must be numbers, and the size above zero"); return; }
    setBusy(true);
    try {
      await api.patch(`/api/venue-maps/objects/${draft.id}`, {
        type: draft.type, label: draft.label?.trim() || undefined, x: draft.x, y: draft.y, width: draft.width, height: draft.height, rotation: draft.rotation, isVisible: draft.isVisible,
        spaceId: draft.type === "space" ? draft.spaceId : null, zoneId: draft.type === "zone" ? draft.zoneId : null, entranceId: draft.type === "entrance" ? draft.entranceId : null,
      });
      toast.success("Shape saved");
      await load();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not save the shape"); }
    finally { setBusy(false); }
  };

  const removeObject = async () => {
    if (!draft) return;
    try { await api.delete(`/api/venue-maps/objects/${draft.id}`); setSelectedId(null); await load(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not delete the shape"); }
  };

  if (failed) return <ErrorState title="Could not load this map" description="The map could not be loaded. Please try again." onRetry={() => void load()} />;
  if (!map) return <LoadingState label="Loading map..." />;

  const field = (key: "x" | "y" | "width" | "height" | "rotation", label: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`obj-${key}`}>{label}</Label>
      <Input id={`obj-${key}`} type="number" step="any" disabled={!editable} value={Number.isFinite(draft?.[key]) ? draft?.[key] : ""} onChange={(e) => setDraft((d) => (d ? { ...d, [key]: e.target.value === "" ? NaN : Number(e.target.value) } : d))} />
    </div>
  );
  const linkOptions = draft?.type === "zone" ? zones : draft?.type === "space" ? spaces : draft?.type === "entrance" ? entrances : null;
  const linkKey = draft?.type === "zone" ? "zoneId" : draft?.type === "space" ? "spaceId" : "entranceId";

  return (
    <div className="space-y-4 rounded-lg border bg-muted/20 p-4" aria-label={`Map editor: ${map.name}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-medium">{map.name} <span className="text-xs font-normal text-muted-foreground">({map.status})</span></h4>
          <p className="text-xs text-muted-foreground">{editable ? "Drag a shape to move it, or select one to set exact values." : map.status === "draft" ? "You have read-only access to this map." : "Published and archived maps are read-only. Make a draft copy to change the layout."}</p>
        </div>
        <Button variant="outline" size="sm" onClick={onClose}>Close editor</Button>
      </div>
      {editable && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Add a shape">
          {OBJECT_TYPES.map((t) => <Button key={t} variant="outline" size="sm" disabled={busy} onClick={() => void addObject(t)}><Plus className="mr-1 h-3.5 w-3.5" />{t}</Button>)}
        </div>
      )}
      <div className="overflow-hidden rounded-md border bg-background">
        <svg ref={svgRef} viewBox={`0 0 ${map.canvasWidth} ${map.canvasHeight}`} className="h-auto w-full touch-none select-none" role="img" aria-label={`${map.name} layout`} onPointerMove={moveDrag} onPointerUp={() => void endDrag()}>
          {map.backgroundUrl && <image href={map.backgroundUrl} x={0} y={0} width={map.canvasWidth} height={map.canvasHeight} preserveAspectRatio="xMidYMid meet" opacity={0.6} />}
          {map.objects.filter((o) => o.isVisible || o.id === selectedId).map((o) => (
            <g key={o.id} transform={`rotate(${o.rotation} ${o.x + o.width / 2} ${o.y + o.height / 2})`} onPointerDown={(e) => startDrag(e, o)} className={editable ? "cursor-move" : "cursor-pointer"}>
              <rect x={o.x} y={o.y} width={o.width} height={o.height} strokeWidth={o.id === selectedId ? 4 : 2} strokeDasharray={o.isVisible ? undefined : "6 4"} className={cn(typeStyle[o.type] ?? typeStyle.custom)} />
              <text x={o.x + o.width / 2} y={o.y + o.height / 2} textAnchor="middle" dominantBaseline="middle" className="fill-foreground" fontSize={Math.max(10, Math.min(o.height / 3, o.width / 8, 28))}>{o.label ?? o.type}</text>
            </g>
          ))}
        </svg>
      </div>
      {map.objects.length === 0 && <p className="text-xs text-muted-foreground">No shapes yet.{editable ? " Add one above." : ""}</p>}
      {draft && (
        <div className="space-y-3 rounded-md border bg-card p-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="obj-type">Type</Label>
              <Select value={draft.type} disabled={!editable} onValueChange={(type) => setDraft({ ...draft, type })}>
                <SelectTrigger id="obj-type"><SelectValue /></SelectTrigger>
                <SelectContent>{OBJECT_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="obj-label">Label</Label>
              <Input id="obj-label" maxLength={160} disabled={!editable} value={draft.label ?? ""} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            </div>
            {linkOptions && (
              <div className="space-y-1.5">
                <Label htmlFor="obj-link">Linked {draft.type}</Label>
                <Select value={draft[linkKey] ?? NONE} disabled={!editable} onValueChange={(v) => setDraft({ ...draft, [linkKey]: v === NONE ? null : v })}>
                  <SelectTrigger id="obj-link"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value={NONE}>Not linked</SelectItem>{linkOptions.map((l) => <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            {field("x", "X")}{field("y", "Y")}{field("width", "Width")}{field("height", "Height")}{field("rotation", "Rotation (deg)")}
            <div className="flex items-center gap-2 pt-6">
              <Checkbox id="obj-visible" disabled={!editable} checked={draft.isVisible} onCheckedChange={(c) => setDraft({ ...draft, isVisible: c === true })} />
              <Label htmlFor="obj-visible" className="font-normal">Visible to visitors</Label>
            </div>
          </div>
          {editable && (
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => void removeObject()}><Trash2 className="mr-1.5 h-4 w-4" />Delete shape</Button>
              <Button size="sm" disabled={busy} onClick={() => void saveObject()}><Save className="mr-1.5 h-4 w-4" />Save shape</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
