import { useEffect, useState } from "react";
import { CalendarDays, ExternalLink, MoreHorizontal, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { usePlatformEventCategories } from "@/hooks/platform/usePlatformAdmin";
import { useExpoMutations, usePlatformExpos, type ExpoView, type PlatformExpo } from "@/hooks/platform/usePlatformExpoCalendar";
import { expoDates, expoDay } from "@/lib/expoCalendar";

const VIEWS: { value: ExpoView; label: string; empty: string }[] = [
  { value: "published", label: "On the calendar", empty: "No expos on the calendar yet." },
  { value: "draft", label: "Drafts", empty: "No drafts." },
  { value: "due", label: "Dates to check", empty: "All dates were checked in the last 45 days." },
  { value: "ended", label: "Ended", empty: "No expo has ended yet." },
  { value: "archived", label: "Removed", empty: "Nothing was removed." },
];

const message = (e: unknown) => (e instanceof Error ? e.message : "That didn't work. Please try again.");
const blank = { name: "", startDate: "", endDate: "", venue: "", city: "", state: "", organizerName: "", summary: "", officialUrl: "", sourceUrl: "", categoryId: "" };
const EVENT_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function ExpoForm({ expo, onClose }: { expo: PlatformExpo | null; onClose: () => void }) {
  const { create, update } = useExpoMutations();
  const { data: categories, isLoading } = usePlatformEventCategories({ limit: 100 });
  const [form, setForm] = useState(expo ? {
    name: expo.name, startDate: expo.startDate, endDate: expo.endDate, venue: expo.venue ?? "", city: expo.city, state: expo.state ?? "", organizerName: expo.organizerName ?? "",
    summary: expo.summary ?? "", officialUrl: expo.officialUrl, sourceUrl: expo.sourceUrl === expo.officialUrl ? "" : expo.sourceUrl, categoryId: expo.category?.id ?? "",
  } : blank);
  const save = expo ? update : create;
  const field = (key: keyof typeof blank, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-2">
      <Label htmlFor={`expo-${key}`}>{label}</Label>
      <Input id={`expo-${key}`} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
    </div>
  );
  const submit = () => {
    const data = { ...form, sourceUrl: form.sourceUrl.trim() || form.officialUrl, categoryId: form.categoryId || null };
    const done = { onSuccess: () => { toast.success(expo ? "Expo saved" : "Added as a draft"); onClose(); } };
    if (expo) update.mutate({ id: expo.id, ...data }, done);
    else create.mutate(data, done);
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <DialogHeader>
            <DialogTitle>{expo ? `Edit ${expo.name}` : "Add an expo"}</DialogTitle>
            <DialogDescription>Only expos that are not run on ExhibitTix. Take the dates from the expo's own website.</DialogDescription>
          </DialogHeader>
          {field("name", "Name", { required: true, maxLength: 160 })}
          <div className="grid gap-4 sm:grid-cols-2">
            {field("startDate", "First day", { type: "date", required: true })}
            {field("endDate", "Last day", { type: "date", required: true, min: form.startDate || undefined })}
            {field("city", "City", { required: true, maxLength: 80 })}
            {field("state", "State (optional)", { maxLength: 80 })}
          </div>
          {field("venue", "Venue (optional)", { maxLength: 200 })}
          {field("officialUrl", "Official website", { required: true, maxLength: 500, inputMode: "url", placeholder: "https://" })}
          {field("sourceUrl", "Page with the dates (optional)", { maxLength: 500, inputMode: "url", placeholder: "Only if it is not the official website" })}
          <div className="space-y-2">
            <Label htmlFor="expo-category">Industry (optional)</Label>
            <SearchableSelect id="expo-category" value={form.categoryId} onValueChange={(categoryId) => setForm({ ...form, categoryId })} loading={isLoading} allLabel="No industry" placeholder="Choose an industry" searchPlaceholder="Search industries" options={(categories?.categories ?? []).map((c) => ({ value: c.id, label: c.name }))} />
          </div>
          {field("organizerName", "Organizer (optional)", { maxLength: 160 })}
          <div className="space-y-2"><Label htmlFor="expo-summary">What is shown there (optional)</Label><Textarea id="expo-summary" rows={2} maxLength={600} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></div>
          {save.isError && <p role="alert" className="text-sm text-destructive-ink">{message(save.error)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : expo ? "Save" : "Add as draft"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LinkEvent({ expo, onClose }: { expo: PlatformExpo; onClose: () => void }) {
  const { update } = useExpoMutations();
  const [link, setLink] = useState("");
  const eventId = link.match(EVENT_ID)?.[0];
  const save = (id: string | null) => update.mutate({ id: expo.id, eventId: id }, { onSuccess: () => { toast.success(id ? "Linked" : "Link removed"); onClose(); } });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (eventId) save(eventId); }}>
          <DialogHeader>
            <DialogTitle>{expo.event ? `Linked to ${expo.event.title}` : "Run on ExhibitTix now?"}</DialogTitle>
            <DialogDescription>The calendar shows our event instead of this listing as soon as the event is published.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2"><Label htmlFor="expo-event">Link to the event page</Label><Input id="expo-event" value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste the event's address" /></div>
          {link && !eventId && <p role="alert" className="text-sm text-destructive-ink">This does not look like one of our event pages.</p>}
          {update.isError && <p role="alert" className="text-sm text-destructive-ink">{message(update.error)}</p>}
          <DialogFooter>
            {expo.event && <Button type="button" variant="outline" onClick={() => save(null)} disabled={update.isPending}>Remove the link</Button>}
            <Button type="submit" disabled={!eventId || update.isPending}>Link the event</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Expos we only list. They are never deleted: a removed one can be put back. */
export default function ExpoCalendar() {
  const [view, setView] = useState<ExpoView>("published");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<PlatformExpo | "new" | null>(null);
  const [linking, setLinking] = useState<PlatformExpo | null>(null);
  const { data, isLoading, isError, refetch } = usePlatformExpos({ view, search, page });
  const { update, addStarterList } = useExpoMutations();

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const change = (id: string, data: { status?: PlatformExpo["status"]; checkedToday?: true }, done: string) =>
    update.mutate({ id, ...data }, { onSuccess: () => toast.success(done), onError: (e) => toast.error(message(e)) });
  const count = (value: ExpoView) => (value === "published" || value === "draft" || value === "due" ? data?.counts[value] : undefined);
  const listings = data?.listings ?? [];
  const pages = data ? Math.ceil(data.total / data.pageSize) : 1;

  return (
    <div className="space-y-6">
      <PageHeader title="Expo calendar" description="Expos not run on ExhibitTix. Visitors see the dates and a link to the official website." actions={<Button onClick={() => setEditing("new")}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add an expo</Button>} />

      {(data?.starterCount ?? 0) > 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">We found {data!.starterCount} Gujarat expos and checked their dates on their own websites. They are added as drafts, so you can look before visitors see them.</p>
          <Button variant="outline" disabled={addStarterList.isPending} onClick={() => addStarterList.mutate(undefined, { onSuccess: ({ added }) => { toast.success(`${added} drafts added`); setView("draft"); setPage(1); }, onError: (e) => toast.error(message(e)) })}>Add as drafts</Button>
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {VIEWS.map((v) => (
            <Button key={v.value} size="sm" variant={view === v.value ? "secondary" : "ghost"} aria-pressed={view === v.value} onClick={() => { setView(v.value); setPage(1); }}>
              {v.label}{count(v.value) ? ` (${count(v.value)})` : ""}
            </Button>
          ))}
        </div>
        <div className="relative lg:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search expos" className="pl-9" placeholder="Name, city or organizer" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} maxLength={100} />
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}</div>
      ) : isError ? (
        <ErrorState title="Couldn't load the expos" description="Please try again." onRetry={() => refetch()} />
      ) : listings.length === 0 ? (
        <EmptyState icon={CalendarDays} title={search ? "No expos match" : VIEWS.find((v) => v.value === view)!.empty} />
      ) : (
        <ul className="space-y-3">
          {listings.map((expo) => (
            <li key={expo.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:flex-row md:items-center">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{expo.name}</p>
                <p className="text-sm text-muted-foreground">{[expoDates(expo.startDate, expo.endDate), expo.city, expo.category?.name].filter(Boolean).join(" · ")}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Dates checked on {expoDay(expo.checkedAt)}{" · "}
                  <a href={expo.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">Open the page<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /><span className="sr-only"> for {expo.name} (opens in a new tab)</span></a>
                </p>
                {expo.event && <p className="mt-1 text-sm">Runs here as {expo.event.title}{expo.event.status !== "PUBLISHED" && ", not published yet"}</p>}
              </div>
              <div className="flex items-center gap-2">
                {expo.status === "DRAFT" && view !== "ended" && <Button size="sm" variant="outline" disabled={update.isPending} aria-label={`Publish ${expo.name}`} onClick={() => change(expo.id, { status: "PUBLISHED" }, "On the calendar")}>Publish</Button>}
                {view === "due" && <Button size="sm" variant="outline" disabled={update.isPending} aria-label={`Dates are right for ${expo.name}`} onClick={() => change(expo.id, { checkedToday: true }, "Marked as checked today")}>Dates are right</Button>}
                {expo.status === "ARCHIVED" && <Button size="sm" variant="outline" disabled={update.isPending} aria-label={`Put back ${expo.name}`} onClick={() => change(expo.id, { status: "DRAFT" }, "Back in drafts")}>Put back</Button>}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label={`More actions for ${expo.name}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setEditing(expo)}>Edit</DropdownMenuItem>
                    {view !== "due" && <DropdownMenuItem onSelect={() => change(expo.id, { checkedToday: true }, "Marked as checked today")}>I checked the dates today</DropdownMenuItem>}
                    <DropdownMenuItem onSelect={() => setLinking(expo)}>Runs on ExhibitTix now</DropdownMenuItem>
                    {expo.status === "PUBLISHED" && <DropdownMenuItem onSelect={() => change(expo.id, { status: "DRAFT" }, "Back in drafts")}>Move to drafts</DropdownMenuItem>}
                    {expo.status !== "ARCHIVED" && <DropdownMenuItem onSelect={() => change(expo.id, { status: "ARCHIVED" }, "Removed. You can put it back from Removed.")}>Remove</DropdownMenuItem>}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}

      {editing && <ExpoForm expo={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {linking && <LinkEvent expo={linking} onClose={() => setLinking(null)} />}
    </div>
  );
}
