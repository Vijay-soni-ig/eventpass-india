import { useEffect, useState } from "react";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { PageHeader } from "@/components/ui/page-header";
import { Plus, Search, Archive, Pencil, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import {
  usePlatformEventFormats,
  useCreateEventFormat,
  useUpdateEventFormat,
  useArchiveEventFormat,
  type PlatformEventFormat,
} from "@/hooks/platform/usePlatformAdmin";

const EMPTY = { name: "", slug: "", active: true, sortOrder: 0 };

export default function EventFormats() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PlatformEventFormat | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [archiveTarget, setArchiveTarget] = useState<PlatformEventFormat | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const { data, isLoading, isFetching, isError, error, refetch } = usePlatformEventFormats({ search, active: showArchived ? "all" : "true" });
  const createFormat = useCreateEventFormat();
  const updateFormat = useUpdateEventFormat();
  const archiveFormat = useArchiveEventFormat();

  const formats = data?.formats ?? [];
  const total = data?.total ?? 0;

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY);
    setDialogOpen(true);
  };
  const openEdit = (format: PlatformEventFormat) => {
    setEditing(format);
    setForm({ name: format.name, slug: format.slug, active: format.active, sortOrder: format.sortOrder });
    setDialogOpen(true);
  };

  const submit = () => {
    if (!form.name.trim()) { toast.error("Format name is required"); return; }
    const payload = { name: form.name.trim(), slug: form.slug.trim() || undefined, active: form.active, sortOrder: Number(form.sortOrder) || 0 };
    const onSuccess = () => { setDialogOpen(false); toast.success(editing ? "Format updated" : "Format created"); };
    const onError = (e: unknown) => toast.error(e instanceof Error ? e.message : "Could not save format");
    if (editing) updateFormat.mutate({ id: editing.id, ...payload }, { onSuccess, onError });
    else createFormat.mutate(payload, { onSuccess, onError });
  };

  const confirmArchive = () => {
    if (!archiveTarget) return;
    archiveFormat.mutate(archiveTarget.id, {
      onSuccess: () => { toast.success("Format archived"); setArchiveTarget(null); },
      onError: (e) => toast.error(e instanceof Error ? e.message : "Could not archive format"),
    });
  };

  return <div className="space-y-6">
    <PlatformBreadcrumb page="Event formats" />
    <PageHeader
      title="Event formats" description="Manage the session styles (talk, workshop, screening...) organizers can give an event and visitors can filter by."
      actions={<Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" />Add format</Button>}
    />

    <Card>
      <CardContent className="flex flex-col gap-3 pt-6 lg:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input aria-label="Search event formats" className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search name or slug..." />
        </div>
        <label className="flex items-center gap-2 text-sm whitespace-nowrap">
          <Checkbox aria-label="Show archived formats" checked={showArchived} onCheckedChange={(v) => setShowArchived(v === true)} />
          Show archived
        </label>
      </CardContent>
    </Card>

    {isLoading ? <Card><CardContent className="py-12 text-center text-muted-foreground">Loading formats…</CardContent></Card> :
      isError ? <Card><CardContent className="flex flex-col items-center gap-3 py-12 text-center text-destructive">
        <p role="alert">{error instanceof Error ? error.message : "Failed to load formats"}</p>
        <Button type="button" variant="outline" onClick={() => void refetch()} disabled={isFetching}>Try again</Button>
      </CardContent></Card> :
      formats.length === 0 ? <Card><CardContent className="py-12 text-center text-muted-foreground">{search ? "No formats match your search." : "No formats found."}</CardContent></Card> :
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">{total} format{total === 1 ? "" : "s"}</CardTitle>
          {isFetching && !isLoading ? <span className="text-xs text-muted-foreground">Updating…</span> : null}
        </CardHeader>
        <CardContent className="space-y-3">
          {formats.map((format) => <div key={format.id} className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="font-medium">{format.name}</p>
                <Badge variant={format.active ? "default" : "secondary"}>{format.active ? "Active" : "Archived"}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">{format.slug} · {format.eventCount} event{format.eventCount === 1 ? "" : "s"}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" size="sm" onClick={() => openEdit(format)}><Pencil className="mr-2 h-4 w-4" />Edit</Button>
              {format.active
                ? <Button variant="ghost" size="sm" onClick={() => setArchiveTarget(format)}><Archive className="mr-2 h-4 w-4" />Archive</Button>
                : <Button variant="ghost" size="sm" onClick={() => updateFormat.mutate({ id: format.id, active: true }, { onSuccess: () => toast.success("Format restored"), onError: (e) => toast.error(e instanceof Error ? e.message : "Could not restore format") })}><RotateCcw className="mr-2 h-4 w-4" />Restore</Button>}
            </div>
          </div>)}
        </CardContent>
      </Card>}

    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing ? "Edit format" : "Add format"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2"><Label htmlFor="event-format-name">Name *</Label><Input id="event-format-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={60} /></div>
          <div className="space-y-2"><Label htmlFor="event-format-slug">Slug</Label><Input id="event-format-slug" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="Auto-generated if blank" maxLength={80} /></div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2"><Label htmlFor="event-format-sort-order">Sort order</Label><Input id="event-format-sort-order" type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })} /></div>
            <label className="flex items-center gap-2 pt-8 text-sm"><Checkbox aria-label="Format active" checked={form.active} onCheckedChange={(v) => setForm({ ...form, active: v === true })} />Active</label>
          </div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button onClick={submit} disabled={createFormat.isPending || updateFormat.isPending}>{editing ? "Save changes" : "Create format"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <AlertDialog open={!!archiveTarget} onOpenChange={(open) => !open && setArchiveTarget(null)}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Archive format?</AlertDialogTitle><AlertDialogDescription>This hides the format from new organizer choices and from the visitor filter. Existing events keep it.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={confirmArchive}>Archive</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
