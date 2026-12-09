import { useState } from "react";
import { Archive, Building2, DoorOpen, Gauge, Layers3, Pencil, Plus, RotateCcw, Save, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api } from "@/lib/apiClient";
import { FieldForm } from "./FieldForm";
import { buildingFields, capacityFields, floorFields, initialValues, spaceFields, toPayload, validateValues, zoneFields, type Field, type Values } from "./venueFields";

export type CapacityRule = { id: string; name: string; status: string; maxOccupancy: number; seatedCapacity: number | null; standingCapacity: number | null; wheelchairCapacity: number | null };
export type Space = { id: string; name: string; code: string | null; type: string; status: string; capacityRules: CapacityRule[] };
export type Zone = { id: string; name: string; code: string | null; type: string; status: string; spaces: Space[] };
export type Floor = { id: string; name: string; code: string | null; level: number; status: string; zones: Zone[] };
export type Building = { id: string; name: string; code: string | null; description?: string | null; status: string; floors: Floor[] };

type Kind = "building" | "floor" | "zone" | "space" | "capacity";
const kinds: Record<Kind, { noun: string; fields: Field[]; add: (venueId: string, parent: string) => string; item: (id: string) => string }> = {
  building: { noun: "building", fields: buildingFields, add: (v) => `/api/venues/${v}/buildings`, item: (id) => `/api/venues/buildings/${id}` },
  floor: { noun: "floor", fields: floorFields, add: (_v, p) => `/api/venues/buildings/${p}/floors`, item: (id) => `/api/venues/floors/${id}` },
  zone: { noun: "zone", fields: zoneFields, add: (_v, p) => `/api/venue-zones/floors/${p}/zones`, item: (id) => `/api/venue-zones/zones/${id}` },
  space: { noun: "space", fields: spaceFields, add: (_v, p) => `/api/venue-spaces/zones/${p}/spaces`, item: (id) => `/api/venue-spaces/spaces/${id}` },
  capacity: { noun: "capacity rule", fields: capacityFields, add: (_v, p) => `/api/venue-capacity/spaces/${p}/rules`, item: (id) => `/api/venue-capacity/rules/${id}` },
};

type Editor = { mode: "add" | "edit"; kind: Kind; id: string };
const label = (value: string) => value.replace(/_/g, " ");

interface Props {
  venueId: string;
  buildings: Building[];
  canManage: boolean;
  showArchived: boolean;
  onChanged: () => void | Promise<void>;
}

/** Building > floor > zone > space > capacity rule, each with add, edit, archive and restore. */
export function Hierarchy({ venueId, buildings, canManage, showArchived, onChanged }: Props) {
  const confirm = useConfirm();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [values, setValues] = useState<Values>({});
  const [busy, setBusy] = useState(false);

  const visible = <T extends { status: string }>(rows: T[]) => (showArchived ? rows : rows.filter((r) => r.status !== "archived"));

  const open = (next: Editor, row?: Record<string, unknown>, defaults?: Record<string, string>) => {
    setEditor(next);
    setValues({ ...initialValues(kinds[next.kind].fields, row), ...(defaults ?? {}) });
  };
  const close = () => { setEditor(null); setValues({}); };

  const save = async () => {
    if (!editor) return;
    const cfg = kinds[editor.kind];
    const editing = editor.mode === "edit";
    const problem = validateValues(cfg.fields, values, editing);
    if (problem) { toast.error(problem); return; }
    setBusy(true);
    try {
      const body = toPayload(cfg.fields, values, editing);
      if (editing) await api.patch(cfg.item(editor.id), body);
      else await api.post(cfg.add(venueId, editor.id), body);
      toast.success(editing ? `${cfg.noun} updated` : `${cfg.noun} added`);
      close();
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Could not save the ${cfg.noun}`);
    } finally {
      setBusy(false);
    }
  };

  const archive = async (kind: Kind, id: string, name: string) => {
    if (!(await confirm({ title: `Archive ${name}?`, description: "It is hidden from the venue. You can restore it from the archived view.", confirmLabel: "Archive", destructive: true }))) return;
    try {
      await api.delete(kinds[kind].item(id));
      toast.success("Archived");
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not archive");
    }
  };

  const restore = async (kind: Kind, id: string) => {
    try {
      await api.post(`${kinds[kind].item(id)}/restore`, {});
      toast.success("Restored");
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore");
    }
  };

  const actions = (kind: Kind, row: { id: string; name: string; status: string }, raw: Record<string, unknown>) => {
    if (!canManage) return null;
    return row.status === "archived" ? (
      <Button variant="ghost" size="icon" aria-label={`Restore ${row.name}`} onClick={() => void restore(kind, row.id)}><RotateCcw className="h-4 w-4" /></Button>
    ) : (
      <span className="flex gap-1">
        <Button variant="ghost" size="icon" aria-label={`Edit ${row.name}`} onClick={() => open({ mode: "edit", kind, id: row.id }, raw)}><Pencil className="h-4 w-4" /></Button>
        <Button variant="ghost" size="icon" aria-label={`Archive ${row.name}`} onClick={() => void archive(kind, row.id, row.name)}><Archive className="h-4 w-4" /></Button>
      </span>
    );
  };

  const addButton = (kind: Kind, parent: string, text: string, defaults?: Record<string, string>) =>
    canManage && !showArchived ? (
      <Button variant="outline" size="sm" onClick={() => open({ mode: "add", kind, id: parent }, undefined, defaults)}><Plus className="mr-1.5 h-4 w-4" />{text}</Button>
    ) : null;

  const formFor = (mode: "add" | "edit", kind: Kind, id: string) =>
    editor && editor.mode === mode && editor.kind === kind && editor.id === id ? (
      <div className="mt-2 space-y-3 rounded-lg border bg-muted/20 p-3">
        <FieldForm idPrefix={`h-${kind}-${id}-${mode}`} fields={kinds[kind].fields} values={values} onChange={setValues} editing={mode === "edit"} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={close}><X className="mr-1.5 h-4 w-4" />Cancel</Button>
          <Button size="sm" disabled={busy} onClick={() => void save()}><Save className="mr-1.5 h-4 w-4" />{mode === "edit" ? "Save changes" : `Add ${kinds[kind].noun}`}</Button>
        </div>
      </div>
    ) : null;

  const dim = (status: string) => (status === "archived" ? "opacity-60" : "");
  const archivedTag = (status: string) => (status === "archived" ? <span className="ml-2 text-xs text-muted-foreground">(archived)</span> : null);

  return (
    <section className="space-y-3" aria-label="Buildings and spaces">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">Buildings, floors, zones and spaces</h3>
        {addButton("building", venueId, "Add building")}
      </div>
      {formFor("add", "building", venueId)}
      {visible(buildings).length === 0 && <p className="text-xs text-muted-foreground">{showArchived ? "Nothing archived." : "No buildings yet. Add a building, then its floors, zones and spaces."}</p>}
      {visible(buildings).map((building) => (
        <div key={building.id} className={`rounded-lg border p-4 ${dim(building.status)}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium"><Building2 className="h-4 w-4" />{building.name}{building.code ? <span className="text-xs font-normal text-muted-foreground">{building.code}</span> : null}{archivedTag(building.status)}</div>
            <div className="flex items-center gap-1">{actions("building", building, building)}{building.status !== "archived" && addButton("floor", building.id, "Add floor", { level: String(building.floors.reduce((max, f) => Math.max(max, f.level), -1) + 1) })}</div>
          </div>
          {formFor("edit", "building", building.id)}
          {formFor("add", "floor", building.id)}
          <div className="mt-3 space-y-3">
            {visible(building.floors).map((floor) => (
              <div key={floor.id} className={`rounded-md bg-muted/30 p-3 ${dim(floor.status)}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium"><Layers3 className="h-4 w-4" />{floor.name}<span className="text-muted-foreground">Level {floor.level}</span>{archivedTag(floor.status)}</div>
                  <div className="flex items-center gap-1">{actions("floor", floor, floor)}{floor.status !== "archived" && addButton("zone", floor.id, "Add zone")}</div>
                </div>
                {formFor("edit", "floor", floor.id)}
                {formFor("add", "zone", floor.id)}
                <div className="mt-3 space-y-2 pl-4 sm:pl-6">
                  {visible(floor.zones).map((zone) => (
                    <div key={zone.id} className={`rounded-md border bg-background p-3 ${dim(zone.status)}`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-sm font-medium">{zone.name}<span className="ml-2 text-xs font-normal text-muted-foreground">{label(zone.type)}</span>{archivedTag(zone.status)}</div>
                        <div className="flex items-center gap-1">{actions("zone", zone, zone)}{zone.status !== "archived" && addButton("space", zone.id, "Add space")}</div>
                      </div>
                      {formFor("edit", "zone", zone.id)}
                      {formFor("add", "space", zone.id)}
                      <div className="mt-2 space-y-1">
                        {visible(zone.spaces).length === 0 && <p className="text-xs text-muted-foreground">No spaces yet.</p>}
                        {visible(zone.spaces).map((space) => (
                          <div key={space.id} className={dim(space.status)}>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                              <span className="flex flex-wrap items-center gap-2"><DoorOpen className="h-3.5 w-3.5" />{space.name}<span className="text-xs">{label(space.type)}{space.code ? ` · ${space.code}` : ""}</span>{archivedTag(space.status)}</span>
                              <span className="flex items-center gap-1">{actions("space", space, space)}{space.status !== "archived" && addButton("capacity", space.id, "Add capacity")}</span>
                            </div>
                            {formFor("edit", "space", space.id)}
                            {formFor("add", "capacity", space.id)}
                            {visible(space.capacityRules).map((rule) => (
                              <div key={rule.id} className={`ml-6 mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground ${dim(rule.status)}`}>
                                <span className="flex items-center gap-1.5"><Gauge className="h-3.5 w-3.5" />{rule.name}: max {rule.maxOccupancy}
                                  {rule.seatedCapacity != null ? `, seated ${rule.seatedCapacity}` : ""}{rule.standingCapacity != null ? `, standing ${rule.standingCapacity}` : ""}{rule.wheelchairCapacity != null ? `, wheelchair ${rule.wheelchairCapacity}` : ""}{archivedTag(rule.status)}</span>
                                {actions("capacity", rule, rule)}
                                {formFor("edit", "capacity", rule.id)}
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
