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
  usePlatformEventLanguages,
  useCreateEventLanguage,
  useUpdateEventLanguage,
  useArchiveEventLanguage,
  type PlatformEventLanguage,
} from "@/hooks/platform/usePlatformAdmin";

const EMPTY = { name: "", slug: "", active: true, sortOrder: 0 };

export default function EventLanguages() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PlatformEventLanguage | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [archiveTarget, setArchiveTarget] = useState<PlatformEventLanguage | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const { data, isLoading, isFetching, isError, error, refetch } = usePlatformEventLanguages({ search, active: showArchived ? "all" : "true" });
  const createLanguage = useCreateEventLanguage();
  const updateLanguage = useUpdateEventLanguage();
  const archiveLanguage = useArchiveEventLanguage();

  const languages = data?.languages ?? [];
  const total = data?.total ?? 0;

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY);
    setDialogOpen(true);
  };
  const openEdit = (language: PlatformEventLanguage) => {
    setEditing(language);
    setForm({ name: language.name, slug: language.slug, active: language.active, sortOrder: language.sortOrder });
    setDialogOpen(true);
  };

  const submit = () => {
    if (!form.name.trim()) { toast.error("Language name is required"); return; }
    const payload = { name: form.name.trim(), slug: form.slug.trim() || undefined, active: form.active, sortOrder: Number(form.sortOrder) || 0 };
    const onSuccess = () => { setDialogOpen(false); toast.success(editing ? "Language updated" : "Language created"); };
    const onError = (e: unknown) => toast.error(e instanceof Error ? e.message : "Could not save language");
    if (editing) updateLanguage.mutate({ id: editing.id, ...payload }, { onSuccess, onError });
    else createLanguage.mutate(payload, { onSuccess, onError });
  };

  const confirmArchive = () => {
    if (!archiveTarget) return;
    archiveLanguage.mutate(archiveTarget.id, {
      onSuccess: () => { toast.success("Language archived"); setArchiveTarget(null); },
      onError: (e) => toast.error(e instanceof Error ? e.message : "Could not archive language"),
    });
  };

  return <div className="space-y-6">
    <PlatformBreadcrumb page="Event languages" />
    <PageHeader
      title="Event languages" description="Manage the languages organizers can mark an event with and visitors can filter by."
      actions={<Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" />Add language</Button>}
    />

    <Card>
      <CardContent className="flex flex-col gap-3 pt-6 lg:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input aria-label="Search event languages" className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search name or slug..." />
        </div>
        <label className="flex items-center gap-2 text-sm whitespace-nowrap">
          <Checkbox aria-label="Show archived languages" checked={showArchived} onCheckedChange={(v) => setShowArchived(v === true)} />
          Show archived
        </label>
      </CardContent>
    </Card>

    {isLoading ? <Card><CardContent className="py-12 text-center text-muted-foreground">Loading languages…</CardContent></Card> :
      isError ? <Card><CardContent className="flex flex-col items-center gap-3 py-12 text-center text-destructive">
        <p role="alert">{error instanceof Error ? error.message : "Failed to load languages"}</p>
        <Button type="button" variant="outline" onClick={() => void refetch()} disabled={isFetching}>Try again</Button>
      </CardContent></Card> :
      languages.length === 0 ? <Card><CardContent className="py-12 text-center text-muted-foreground">{search ? "No languages match your search." : "No languages found."}</CardContent></Card> :
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">{total} language{total === 1 ? "" : "s"}</CardTitle>
          {isFetching && !isLoading ? <span className="text-xs text-muted-foreground">Updating…</span> : null}
        </CardHeader>
        <CardContent className="space-y-3">
          {languages.map((language) => <div key={language.id} className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="font-medium">{language.name}</p>
                <Badge variant={language.active ? "default" : "secondary"}>{language.active ? "Active" : "Archived"}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">{language.slug} · {language.eventCount} event{language.eventCount === 1 ? "" : "s"}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" size="sm" onClick={() => openEdit(language)}><Pencil className="mr-2 h-4 w-4" />Edit</Button>
              {language.active
                ? <Button variant="ghost" size="sm" onClick={() => setArchiveTarget(language)}><Archive className="mr-2 h-4 w-4" />Archive</Button>
                : <Button variant="ghost" size="sm" onClick={() => updateLanguage.mutate({ id: language.id, active: true }, { onSuccess: () => toast.success("Language restored"), onError: (e) => toast.error(e instanceof Error ? e.message : "Could not restore language") })}><RotateCcw className="mr-2 h-4 w-4" />Restore</Button>}
            </div>
          </div>)}
        </CardContent>
      </Card>}

    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing ? "Edit language" : "Add language"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2"><Label htmlFor="event-language-name">Name *</Label><Input id="event-language-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={60} /></div>
          <div className="space-y-2"><Label htmlFor="event-language-slug">Slug</Label><Input id="event-language-slug" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="Auto-generated if blank" maxLength={80} /></div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2"><Label htmlFor="event-language-sort-order">Sort order</Label><Input id="event-language-sort-order" type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })} /></div>
            <label className="flex items-center gap-2 pt-8 text-sm"><Checkbox aria-label="Language active" checked={form.active} onCheckedChange={(v) => setForm({ ...form, active: v === true })} />Active</label>
          </div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button onClick={submit} disabled={createLanguage.isPending || updateLanguage.isPending}>{editing ? "Save changes" : "Create language"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <AlertDialog open={!!archiveTarget} onOpenChange={(open) => !open && setArchiveTarget(null)}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Archive language?</AlertDialogTitle><AlertDialogDescription>This hides the language from new organizer choices and from the visitor filter. Existing events keep it.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={confirmArchive}>Archive</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
