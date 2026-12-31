import { useEffect, useMemo, useState } from "react";
import { readableCode } from "@/lib/eventLabels";
import { ChevronLeft, ChevronRight, EyeOff, Pencil, Plus, RotateCcw, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useOutletContext } from "react-router-dom";
import { toast } from "sonner";
import {
  PARTICIPANT_TYPES,
  type ParticipantType,
  type EventParticipant,
  type ParticipantSort,
  useArchiveEventParticipant,
  useCreateEventParticipant,
  useEventModules,
  useEventParticipants,
  useRestoreEventParticipant,
  useSetEventModule,
  useUpdateEventParticipant,
} from "@/hooks/organizer/useEventParticipants";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";
import { pageBounds } from "@/lib/visitorList";
import {
  MODULE_FOR_TAB,
  MODULE_LABEL,
  TAB_LABEL,
  TAB_NOUN,
  firstEnabledTab,
  hiddenFromEventPage,
  participantTypeLabel,
  type ParticipantModule,
} from "@/lib/participantList";

const emptyForm = {
  name: "",
  title: "",
  organization: "",
  bio: "",
  email: "",
  phone: "",
  website: "",
  photoUrl: "",
  sortOrder: 0,
  isPublic: true,
  status: "ACTIVE" as "ACTIVE" | "INACTIVE",
};

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export interface ParticipantsProps {
  eventId?: string;
  canEdit?: boolean;
}

export default function Participants({ eventId: eventIdProp, canEdit: canEditProp }: ParticipantsProps = {}) {
  const workspaceContext = useOutletContext<EventWorkspaceContext | undefined>();
  const eventId = eventIdProp ?? workspaceContext?.exhibition.eventId;
  const canEdit = canEditProp ?? workspaceContext?.canEdit ?? false;
  const confirm = useConfirm();
  const [chosenType, setChosenType] = useState<ParticipantType | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"ACTIVE" | "INACTIVE" | "ARCHIVED">("ACTIVE");
  const [sortBy, setSortBy] = useState<ParticipantSort>("sortOrder");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<EventParticipant | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [showForm, setShowForm] = useState(false);

  const modules = useEventModules(eventId);
  const setModule = useSetEventModule(eventId);
  const enabledModules = useMemo(
    () => new Set((modules.data ?? []).filter((item) => item.enabled).map((item) => item.moduleType)),
    [modules.data],
  );
  // Until the organizer picks a tab, open the first one that is switched on.
  const type = chosenType ?? firstEnabledTab(PARTICIPANT_TYPES, enabledModules);
  const currentModule = MODULE_FOR_TAB[type];
  const currentModuleEnabled = enabledModules.has(currentModule);
  const noun = TAB_NOUN[type];
  // How the list is named in messages: "No speakers yet", "Couldn't load participants".
  const tabName = type === "PARTICIPANT" ? "participants" : TAB_LABEL[type].toLowerCase();

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [type, search, status, sortBy, sortDir]);

  const query = useEventParticipants(eventId, type, search, status, page, sortBy, sortDir, currentModuleEnabled);
  const create = useCreateEventParticipant(eventId, type);
  const update = useUpdateEventParticipant(eventId, type);
  const archive = useArchiveEventParticipant(eventId, type);
  const restore = useRestoreEventParticipant(eventId, type);

  const busy = create.isPending || update.isPending || setModule.isPending;
  const bounds = pageBounds(query.data?.page ?? page, query.data?.pageSize ?? 25, query.data?.total ?? 0);
  // Staff are never shown on the event page (the server refuses it), so the form doesn't offer it.
  const editingStaff = editing ? editing.participantType === "STAFF" : type === "STAFF";

  const openCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm, isPublic: type !== "STAFF" });
    setShowForm(true);
  };

  const openEdit = (item: EventParticipant) => {
    setEditing(item);
    setForm({
      name: item.name,
      title: item.title ?? "",
      organization: item.organization ?? "",
      bio: item.bio ?? "",
      email: item.email ?? "",
      phone: item.phone ?? "",
      website: item.website ?? "",
      photoUrl: item.photoUrl ?? "",
      sortOrder: item.sortOrder,
      isPublic: item.isPublic,
      status: item.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
    });
    setShowForm(true);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) {
      toast.error("Enter a name");
      return;
    }
    try {
      const payload = {
        ...form,
        isPublic: editingStaff ? false : form.isPublic,
        name: form.name.trim(),
        title: form.title.trim() || undefined,
        organization: form.organization.trim() || undefined,
        bio: form.bio.trim() || undefined,
        email: form.email.trim() || undefined,
        phone: form.phone.trim() || undefined,
        website: form.website.trim() || undefined,
        photoUrl: form.photoUrl.trim() || undefined,
      };
      if (editing) {
        await update.mutateAsync({ id: editing.id, data: payload });
        toast.success(`${capitalize(noun)} updated`);
      } else {
        const { status: _status, ...createPayload } = payload;
        await create.mutateAsync(createPayload);
        toast.success(`${capitalize(noun)} added`);
      }
      setShowForm(false);
      setEditing(null);
      setPage(1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Couldn't save the ${noun}`);
    }
  };

  const toggleModule = async (moduleType: ParticipantModule) => {
    const turningOff = enabledModules.has(moduleType);
    if (turningOff) {
      const ok = await confirm({
        title: `Turn off ${MODULE_LABEL[moduleType]}?`,
        description:
          moduleType === "PARTICIPANTS"
            ? "Participants and staff disappear from the event page, and you can't add or edit them until you turn this back on. Nothing is deleted."
            : `${MODULE_LABEL[moduleType]} disappear from the event page, and you can't add or edit them until you turn this back on. Nothing is deleted.`,
        confirmLabel: "Turn off",
      });
      if (!ok) return;
    }
    setModule.mutate(
      { moduleType, enabled: !turningOff },
      {
        onSuccess: () => toast.success(`${MODULE_LABEL[moduleType]} turned ${turningOff ? "off" : "on"}`),
        onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't change that"),
      },
    );
  };

  if (!eventId) {
    return <EmptyState title="Participants aren't available yet" description="This exhibition isn't set up for participants yet. Contact support if this doesn't change." />;
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">Event participants</h2>
        <p className="text-sm text-muted-foreground">Speakers, sponsors, vendors, partners and staff for this event. Active, public people appear on the event page.</p>
      </div>

      {canEdit && (
        <div className="rounded-xl border bg-card p-4">
          <div className="mb-3">
            <h3 className="font-semibold">Participant types</h3>
            <p className="text-sm text-muted-foreground">Turn on only what this event uses. Each type adds its tab here and its section on the event page. Staff belong to Participants and are never shown publicly.</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {(Object.keys(MODULE_LABEL) as ParticipantModule[]).map((moduleType) => {
              const enabled = enabledModules.has(moduleType);
              return (
                <Button key={moduleType} type="button" variant={enabled ? "default" : "outline"} onClick={() => void toggleModule(moduleType)} disabled={setModule.isPending || modules.isLoading} aria-pressed={enabled}>
                  {MODULE_LABEL[moduleType]}: {enabled ? "On" : "Off"}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex gap-2 overflow-x-auto border-b" role="group" aria-label="Participant types" tabIndex={0}>
          {PARTICIPANT_TYPES.map((item) => {
            const enabled = enabledModules.has(MODULE_FOR_TAB[item]);
            return (
              <button
                key={item}
                type="button"
                disabled={!enabled}
                onClick={() => { setChosenType(item); setEditing(null); setShowForm(false); }}
                className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${type === item ? "border-primary text-primary font-medium" : "border-transparent text-muted-foreground"} ${!enabled ? "cursor-not-allowed opacity-40" : ""}`}
                aria-current={type === item ? "page" : undefined}
                title={!enabled ? `${MODULE_LABEL[MODULE_FOR_TAB[item]]} is off` : undefined}
              >
                {TAB_LABEL[item]}
              </button>
            );
          })}
        </div>
        {canEdit && currentModuleEnabled && (
          <Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" />Add {noun}</Button>
        )}
      </div>

      {modules.isLoading ? (
        <LoadingState label="Loading participants..." />
      ) : !currentModuleEnabled ? (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <h3 className="font-semibold">{MODULE_LABEL[currentModule]} is off for this event</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {canEdit ? `Turn it on to manage ${tabName}.` : `Ask an organizer with edit access to turn it on.`}
          </p>
          {canEdit && <Button className="mt-4" onClick={() => void toggleModule(currentModule)}>Turn on {MODULE_LABEL[currentModule]}</Button>}
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3 md:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search by name, role or organization" aria-label={`Search ${type === "PARTICIPANT" ? "all participants" : tabName}`} />
            </div>
            <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="h-10 rounded-md border border-input bg-background px-3 text-sm" aria-label="Participant status">
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="ARCHIVED">Archived</option>
            </select>
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value as ParticipantSort)} className="h-10 rounded-md border border-input bg-background px-3 text-sm" aria-label="Sort participants">
              <option value="sortOrder">Display order</option>
              <option value="name">Name</option>
              <option value="organization">Organization</option>
              <option value="createdAt">Date added</option>
            </select>
            <Button type="button" variant="outline" onClick={() => setSortDir((value) => value === "asc" ? "desc" : "asc")} aria-label={`Sort direction: ${sortDir === "asc" ? "ascending" : "descending"}`}>
              {sortDir === "asc" ? "Ascending" : "Descending"}
            </Button>
          </div>

          {showForm && canEdit && (
            <form onSubmit={save} className="rounded-xl border bg-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">{editing ? `Edit ${editing.name}` : `Add ${noun}`}</h3>
                <Button type="button" variant="ghost" onClick={() => setShowForm(false)}>Cancel</Button>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {([
                  ["name", "Name", "text", undefined],
                  ["title", "Title / Role", "text", undefined],
                  ["organization", "Organization", "text", undefined],
                  ["email", "Email", "email", undefined],
                  ["phone", "Phone", "tel", undefined],
                  ["website", "Website", "url", "https://"],
                  ["photoUrl", "Photo URL", "url", "https://"],
                ] as const).map(([key, label, inputType, placeholder]) => (
                  <div key={key} className="space-y-1">
                    <label className="text-sm font-medium" htmlFor={`participant-${key}`}>{label}</label>
                    <Input id={`participant-${key}`} value={form[key]} placeholder={placeholder} required={key === "name"} onChange={(e) => setForm((current) => ({ ...current, [key]: e.target.value }))} type={inputType} />
                  </div>
                ))}
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium" htmlFor="participant-bio">Bio / Description</label>
                <Textarea id="participant-bio" value={form.bio} onChange={(e) => setForm((current) => ({ ...current, bio: e.target.value }))} rows={4} />
              </div>
              <div className="flex flex-wrap items-center gap-4">
                {editingStaff ? (
                  <p className="text-sm text-muted-foreground">Staff are never shown on the event page.</p>
                ) : (
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isPublic} onChange={(e) => setForm((current) => ({ ...current, isPublic: e.target.checked }))} /> Show on the event page</label>
                )}
                <label className="flex items-center gap-2 text-sm"><span>Display order</span><Input className="w-24" type="number" min={0} max={100000} value={form.sortOrder} onChange={(e) => setForm((current) => ({ ...current, sortOrder: Number(e.target.value) || 0 }))} /></label>
                {editing && (
                  <label className="flex items-center gap-2 text-sm" htmlFor="participant-record-status"><span>Status</span>
                    <select id="participant-record-status" aria-label="Participant record status" value={form.status} onChange={(e) => setForm((current) => ({ ...current, status: e.target.value as typeof form.status }))} className="h-9 rounded-md border border-input bg-background px-2">
                      <option value="ACTIVE">Active</option>
                      <option value="INACTIVE">Inactive</option>
                    </select>
                  </label>
                )}
              </div>
              <Button type="submit" disabled={busy}>{busy ? "Saving..." : editing ? "Save changes" : "Create"}</Button>
            </form>
          )}

          {query.isLoading ? <LoadingState label={`Loading ${tabName}...`} /> : query.isError ? (
            <ErrorState title={`Couldn't load ${tabName}`} description={query.error instanceof Error ? query.error.message : "Check your connection and try again."} onRetry={() => query.refetch()} />
          ) : query.data?.items.length ? (
            <>
              <div className="grid gap-3">
                {query.data.items.map((item) => {
                  const hidden = type === "STAFF" ? null : hiddenFromEventPage(item, enabledModules);
                  return (
                    <div key={item.id} className="rounded-xl border bg-card p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-medium">{item.name}</h3>
                            {type === "PARTICIPANT" && <span className="rounded-full border px-2 py-0.5 text-xs">{participantTypeLabel(item)}</span>}
                            <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{readableCode(item.status)}</span>
                          </div>
                          <p className="text-sm text-muted-foreground">{[item.title, item.organization].filter(Boolean).join(" · ") || "No role or organization"}</p>
                          {item.email && <p className="text-sm mt-1">{item.email}</p>}
                          {hidden && (
                            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><EyeOff className="h-3 w-3" aria-hidden />{hidden}</p>
                          )}
                        </div>
                        {canEdit && (
                          <div className="flex gap-2">
                            {item.status === "ARCHIVED" ? (
                              <Button size="sm" variant="outline" onClick={() => restore.mutate(item.id, { onSuccess: () => toast.success("Restored"), onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't restore") })} disabled={restore.isPending}><RotateCcw className="mr-1 h-4 w-4" />Restore</Button>
                            ) : (
                              <>
                                <Button size="sm" variant="outline" onClick={() => openEdit(item)}><Pencil className="mr-1 h-4 w-4" />Edit</Button>
                                <Button size="sm" variant="ghost" onClick={() => archive.mutate(item.id, { onSuccess: () => toast.success("Archived"), onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't archive") })} disabled={archive.isPending}><Trash2 className="mr-1 h-4 w-4" />Archive</Button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between border-t pt-4">
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  Showing {bounds.from}–{bounds.to} of {query.data.total} · Page {query.data.page} of {bounds.totalPages}
                </p>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft className="mr-1 h-4 w-4" />Previous</Button>
                  <Button variant="outline" size="sm" disabled={page >= bounds.totalPages} onClick={() => setPage((value) => Math.min(bounds.totalPages, value + 1))}>Next<ChevronRight className="ml-1 h-4 w-4" /></Button>
                </div>
              </div>
            </>
          ) : (
            <EmptyState
              title={search ? `No ${tabName} match “${search}”` : status === "ACTIVE" ? `No ${tabName} yet` : `No ${status === "ARCHIVED" ? "archived" : "inactive"} ${tabName}`}
              description={search ? "Try a different search." : status === "ACTIVE" && canEdit ? `Add your first ${noun} to this event.` : "Switch the status filter to see the others."}
            />
          )}
        </>
      )}
    </div>
  );
}
