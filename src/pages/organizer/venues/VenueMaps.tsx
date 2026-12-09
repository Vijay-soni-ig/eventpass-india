import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, Copy, Pencil, Plus, RotateCcw, Save, Send, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api } from "@/lib/apiClient";
import { FieldForm } from "./FieldForm";
import type { Building } from "./Hierarchy";
import { MapEditor } from "./MapEditor";
import { initialValues, toPayload, validateValues, type Field, type Values } from "./venueFields";

type VenueMapRow = { id: string; name: string; status: string; floorId: string | null; description: string | null; backgroundUrl: string | null; canvasWidth: string | number; canvasHeight: string | number; version: number; _count?: { objects: number } };
const WHOLE = "none";

interface Props { venueId: string; buildings: Building[]; canManage: boolean; showArchived: boolean }

/** Venue maps: create, lay out (MapEditor), publish, archive, restore. A published map is read-only; "Draft copy" starts a new editable version. */
export function VenueMaps({ venueId, buildings, canManage, showArchived }: Props) {
  const confirm = useConfirm();
  const [maps, setMaps] = useState<VenueMapRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [layoutId, setLayoutId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const floors = useMemo(() => buildings.filter((b) => b.status !== "archived").flatMap((b) => b.floors.filter((f) => f.status !== "archived").map((f) => ({ id: f.id, label: `${b.name} / ${f.name}` }))), [buildings]);
  const fields: Field[] = useMemo(() => [
    { key: "name", label: "Map name", kind: "text", required: true, placeholder: "e.g. Ground floor plan" },
    { key: "floorId", label: "Floor", kind: "select", options: [{ value: WHOLE, label: "Whole venue" }, ...floors.map((f) => ({ value: f.id, label: f.label }))], defaultValue: WHOLE },
    { key: "canvasWidth", label: "Canvas width", kind: "number", required: true, min: 1, max: 100000, defaultValue: "1200" },
    { key: "canvasHeight", label: "Canvas height", kind: "number", required: true, min: 1, max: 100000, defaultValue: "800" },
    { key: "backgroundUrl", label: "Background image URL", kind: "text", clearable: true, full: true, placeholder: "https://… (optional floor plan image)" },
  ], [floors]);
  const [values, setValues] = useState<Values>(() => initialValues(fields));

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const data = await api.get<{ maps: VenueMapRow[] }>(`/api/venue-maps/venues/${venueId}/maps${showArchived ? "?status=archived" : ""}`);
      setMaps(data.maps);
    } catch { setFailed(true); }
  }, [venueId, showArchived]);
  useEffect(() => { void load(); }, [load]);

  const body = (editing: boolean) => {
    const out = toPayload(fields, values, editing);
    if (out.floorId === WHOLE) { if (editing) out.floorId = null; else delete out.floorId; }
    return out;
  };

  const save = async () => {
    const problem = validateValues(fields, values, editingId !== null);
    if (problem) { toast.error(problem); return; }
    setBusy(true);
    try {
      if (editingId) await api.patch(`/api/venue-maps/maps/${editingId}`, body(true));
      else await api.post(`/api/venue-maps/venues/${venueId}/maps`, body(false));
      toast.success(editingId ? "Map updated" : "Map created");
      setAdding(false); setEditingId(null);
      await load();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not save the map"); }
    finally { setBusy(false); }
  };

  const run = async (action: () => Promise<unknown>, done: string) => {
    try { await action(); toast.success(done); await load(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "That did not work"); }
  };

  const publish = async (m: VenueMapRow) => {
    if (!(await confirm({ title: `Publish ${m.name}?`, description: "Visitors see a published map on the event page. Any other published map for the same floor is archived. A published map cannot be edited, but you can make a draft copy.", confirmLabel: "Publish" }))) return;
    await run(() => api.post(`/api/venue-maps/maps/${m.id}/publish`, {}), "Map published");
  };
  const archive = async (m: VenueMapRow) => {
    if (!(await confirm({ title: `Archive ${m.name}?`, description: "You can restore it from the archived view.", confirmLabel: "Archive", destructive: true }))) return;
    await run(() => api.delete(`/api/venue-maps/maps/${m.id}`), "Map archived");
  };
  const copy = (m: VenueMapRow) => run(async () => {
    const { map: source } = await api.get<{ map: { objects: Array<Record<string, unknown>> } }>(`/api/venue-maps/maps/${m.id}`);
    const existing = new Set((maps ?? []).map((x) => x.name));
    let name = `${m.name} (draft copy)`;
    for (let n = 2; existing.has(name); n++) name = `${m.name} (draft copy ${n})`;
    const { map } = await api.post<{ map: { id: string } }>(`/api/venue-maps/venues/${venueId}/maps`, { name, floorId: m.floorId ?? undefined, description: m.description ?? undefined, backgroundUrl: m.backgroundUrl ?? undefined, canvasWidth: Number(m.canvasWidth), canvasHeight: Number(m.canvasHeight) });
    for (const o of source.objects) {
      await api.post(`/api/venue-maps/maps/${map.id}/objects`, { type: o.type, label: o.label ?? undefined, spaceId: o.spaceId, zoneId: o.zoneId, entranceId: o.entranceId, x: Number(o.x), y: Number(o.y), width: Number(o.width), height: Number(o.height), rotation: Number(o.rotation), zIndex: o.zIndex, isVisible: o.isVisible });
    }
  }, "Draft copy created");

  const form = (adding || editingId) && (
    <div className="mt-3 space-y-3 rounded-lg border bg-muted/20 p-3">
      <FieldForm idPrefix={`map-${editingId ?? "new"}`} fields={fields} values={values} onChange={setValues} editing={editingId !== null} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => { setAdding(false); setEditingId(null); }}><X className="mr-1.5 h-4 w-4" />Cancel</Button>
        <Button size="sm" disabled={busy} onClick={() => void save()}><Save className="mr-1.5 h-4 w-4" />{editingId ? "Save changes" : "Create map"}</Button>
      </div>
    </div>
  );

  return (
    <section className="rounded-lg border p-4" aria-label="Maps">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">Maps</h3>
        {canManage && !showArchived && !adding && !editingId && (
          <Button variant="outline" size="sm" onClick={() => { setValues(initialValues(fields)); setAdding(true); }}><Plus className="mr-1.5 h-4 w-4" />Add map</Button>
        )}
      </div>
      <div className="mt-2 space-y-1">
        {failed ? <p className="text-xs text-destructive">Could not load maps. <button type="button" className="underline" onClick={() => void load()}>Try again</button></p>
          : maps === null ? <p className="text-xs text-muted-foreground">Loading...</p>
          : maps.length === 0 ? <p className="text-xs text-muted-foreground">{showArchived ? "Nothing archived." : "No maps yet. A map shows visitors where halls, entrances and facilities are."}</p>
          : maps.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md px-1 py-0.5 text-sm">
              <div className="min-w-0">
                <span className="font-medium">{m.name}</span>
                <span className="ml-2 text-xs text-muted-foreground">{m.status}{m.status === "published" ? ` v${m.version}` : ""} · {floors.find((f) => f.id === m.floorId)?.label ?? "whole venue"} · {m._count?.objects ?? 0} shapes</span>
              </div>
              <div className="flex shrink-0 flex-wrap gap-1">
                {showArchived ? (canManage && <Button variant="ghost" size="icon" aria-label={`Restore ${m.name}`} onClick={() => void run(() => api.post(`/api/venue-maps/maps/${m.id}/restore`, {}), "Map restored")}><RotateCcw className="h-4 w-4" /></Button>) : (
                  <>
                    <Button variant="outline" size="sm" onClick={() => setLayoutId(layoutId === m.id ? null : m.id)}>{m.status === "draft" && canManage ? "Edit layout" : "View layout"}</Button>
                    {canManage && m.status === "draft" && (
                      <>
                        <Button variant="ghost" size="icon" aria-label={`Edit details of ${m.name}`} onClick={() => { setAdding(false); setEditingId(m.id); setValues({ ...initialValues(fields), name: m.name, floorId: m.floorId ?? WHOLE, canvasWidth: String(Number(m.canvasWidth)), canvasHeight: String(Number(m.canvasHeight)), backgroundUrl: m.backgroundUrl ?? "" }); }}><Pencil className="h-4 w-4" /></Button>
                        <Button variant="ghost" size="icon" aria-label={`Publish ${m.name}`} onClick={() => void publish(m)}><Send className="h-4 w-4" /></Button>
                      </>
                    )}
                    {canManage && m.status !== "draft" && <Button variant="ghost" size="icon" aria-label={`Make a draft copy of ${m.name}`} onClick={() => void copy(m)}><Copy className="h-4 w-4" /></Button>}
                    {canManage && <Button variant="ghost" size="icon" aria-label={`Archive ${m.name}`} onClick={() => void archive(m)}><Archive className="h-4 w-4" /></Button>}
                  </>
                )}
              </div>
            </div>
          ))}
      </div>
      {form}
      {layoutId && <div className="mt-3"><MapEditor key={layoutId + (maps?.find((m) => m.id === layoutId)?.status ?? "")} mapId={layoutId} venueId={venueId} buildings={buildings} canManage={canManage} onClose={() => { setLayoutId(null); void load(); }} /></div>}
    </section>
  );
}
