import { useCallback, useEffect, useState } from "react";
import { Archive, Pencil, Plus, RotateCcw, Save, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";
import { FieldForm } from "./FieldForm";
import { initialValues, toPayload, validateValues, type FlatConfig, type Values } from "./venueFields";

type Row = Record<string, unknown> & { id: string; status: string; name?: string; title?: string };

const label = (value: unknown) => String(value ?? "").replace(/_/g, " ");
const yes = (value: unknown, text: string) => (value ? text : null);

/** One short line describing a row, built from whatever its section stores. */
function summary(row: Row): string {
  const parts: Array<string | null> = [
    row.type ? label(row.type) : null,
    row.code ? `code ${row.code}` : null,
    row.totalSpaces !== undefined ? `${row.totalSpaces} spaces` : null,
    Number(row.accessibleSpaces) > 0 ? `${row.accessibleSpaces} accessible` : null,
    Number(row.evChargingSpaces) > 0 ? `${row.evChargingSpaces} EV` : null,
    row.capacity !== undefined ? `${row.capacity} seats` : null,
    Number(row.accessibleSeats) > 0 ? `${row.accessibleSeats} accessible seats` : null,
    row.rowCount && row.seatsPerRow ? `${row.rowCount} rows x ${row.seatsPerRow}` : null,
    row.quantity !== undefined ? `quantity ${row.quantity}` : null,
    yes(row.isAccessible, "accessible"),
    yes(row.isEmergencyExit, "emergency exit"),
    row.isPublic === false ? "staff only" : null,
    typeof row.startsAt === "string" && typeof row.endsAt === "string" ? `${formatDateTime(row.startsAt)} to ${formatDateTime(row.endsAt)}` : null,
    row.title && row.status !== "active" ? label(row.status) : null,
  ];
  return parts.filter(Boolean).join(" · ");
}

interface Props {
  venueId: string;
  config: FlatConfig;
  canManage: boolean;
  showArchived: boolean;
  /** Called after any change so a parent summary (counts) can refresh. */
  onChanged?: () => void;
}

/**
 * A venue-wide list (entrances, parking, seating, facilities, availability, maintenance) with add, edit, archive and restore.
 * Everything the API accepts for the section is a field in the form, so nothing is silently defaulted on the person's behalf.
 */
export function FlatSection({ venueId, config, canManage, showArchived, onChanged }: Props) {
  const confirm = useConfirm();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [values, setValues] = useState<Values>(() => initialValues(config.fields));
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const query = showArchived ? "?status=archived" : "";
      const data = await api.get<Record<string, Row[]>>(`${config.collection(venueId)}${query}`);
      setRows(data[config.listKey] ?? []);
    } catch {
      setFailed(true);
    }
  }, [config, venueId, showArchived]);

  useEffect(() => { void load(); }, [load]);

  const after = async () => { await load(); onChanged?.(); };
  const closeForm = () => { setAdding(false); setEditingId(null); setValues(initialValues(config.fields)); };

  const save = async () => {
    const editing = editingId !== null;
    const problem = validateValues(config.fields, values, editing);
    if (problem) { toast.error(problem); return; }
    setBusy(true);
    try {
      const body = toPayload(config.fields, values, editing);
      if (editing) await api.patch(config.item(editingId), body);
      else await api.post(config.collection(venueId), body);
      toast.success(editing ? `${config.title} updated` : `${config.title}: ${config.singular} added`);
      closeForm();
      await after();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Could not save the ${config.singular}`);
    } finally {
      setBusy(false);
    }
  };

  const archive = async (row: Row) => {
    const name = row.name ?? row.title ?? config.singular;
    if (!(await confirm({ title: `Archive ${name}?`, description: "It is hidden from the venue. You can restore it from the archived view.", confirmLabel: "Archive", destructive: true }))) return;
    try {
      await api.delete(config.item(row.id));
      toast.success("Archived");
      await after();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not archive");
    }
  };

  const restore = async (row: Row) => {
    try {
      await api.post(`${config.item(row.id)}/restore`, {});
      toast.success("Restored");
      await after();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore");
    }
  };

  const form = (adding || editingId) && (
    <div className="mt-3 space-y-3 rounded-lg border bg-muted/20 p-3">
      <FieldForm idPrefix={`${config.singular.replace(/\s/g, "-")}-${venueId}-${editingId ?? "new"}`} fields={config.fields} values={values} onChange={setValues} editing={editingId !== null} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={closeForm}><X className="mr-1.5 h-4 w-4" />Cancel</Button>
        <Button size="sm" disabled={busy} onClick={() => void save()}><Save className="mr-1.5 h-4 w-4" />{editingId ? "Save changes" : `Add ${config.singular}`}</Button>
      </div>
    </div>
  );

  return (
    <section className="rounded-lg border p-4" aria-label={config.title}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{config.title}</h3>
        {canManage && !showArchived && !adding && !editingId && (
          <Button variant="outline" size="sm" onClick={() => { setValues(initialValues(config.fields)); setAdding(true); }}><Plus className="mr-1.5 h-4 w-4" />Add {config.singular}</Button>
        )}
      </div>
      <div className="mt-2 space-y-1">
        {failed ? (
          <p className="text-xs text-destructive">Could not load this list. <button type="button" className="underline" onClick={() => void load()}>Try again</button></p>
        ) : rows === null ? (
          <p className="text-xs text-muted-foreground">Loading...</p>
        ) : rows.length === 0 ? (
          <p className="text-xs text-muted-foreground">{showArchived ? "Nothing archived." : config.empty}</p>
        ) : rows.map((row) => (
          <div key={row.id} className="flex items-start justify-between gap-2 rounded-md px-1 py-0.5 text-sm">
            <div className="min-w-0">
              <span className="font-medium">{row.name ?? row.title}</span>
              {summary(row) && <span className="ml-2 text-xs text-muted-foreground">{summary(row)}</span>}
            </div>
            {canManage && (
              <div className="flex shrink-0 gap-1">
                {showArchived ? (
                  <Button variant="ghost" size="icon" aria-label={`Restore ${row.name ?? row.title}`} onClick={() => void restore(row)}><RotateCcw className="h-4 w-4" /></Button>
                ) : (
                  <>
                    <Button variant="ghost" size="icon" aria-label={`Edit ${row.name ?? row.title}`} onClick={() => { setAdding(false); setEditingId(row.id); setValues(initialValues(config.fields, row)); }}><Pencil className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" aria-label={`Archive ${row.name ?? row.title}`} onClick={() => void archive(row)}><Archive className="h-4 w-4" /></Button>
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {form}
    </section>
  );
}
