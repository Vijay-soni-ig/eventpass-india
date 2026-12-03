import { useEffect, useState } from "react";
import { Archive, ImageIcon, Pencil, Plus, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/components/ui/confirm-dialog";
import {
  useArchiveCity, useCreateCity, usePlatformCities, useUpdateCity, useUploadCityImage,
  type PlatformCity,
} from "@/hooks/platform/usePlatformCities";

const EMPTY = { name: "", state: "", aliases: "", featured: false, sortOrder: 0, imageAlt: "", imageCredit: "", imageSourceUrl: "", imageLicence: "" };

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export default function Cities() {
  const confirm = useConfirm();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PlatformCity | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const { data, isLoading, isError, error, refetch, isFetching } = usePlatformCities({ search, showArchived });
  const create = useCreateCity();
  const update = useUpdateCity();
  const archive = useArchiveCity();
  const upload = useUploadCityImage();
  const saving = create.isPending || update.isPending || upload.isPending;
  const cities = data?.cities ?? [];

  const openCreate = () => { setEditing(null); setForm(EMPTY); setFile(null); setDialogOpen(true); };
  const openEdit = (c: PlatformCity) => {
    setEditing(c);
    setForm({ name: c.name, state: c.state ?? "", aliases: c.aliases.join(", "), featured: c.featured, sortOrder: c.sortOrder, imageAlt: c.imageAlt ?? "", imageCredit: c.imageCredit ?? "", imageSourceUrl: c.imageSourceUrl ?? "", imageLicence: c.imageLicence ?? "" });
    setFile(null);
    setDialogOpen(true);
  };

  const altMissing = !!file && form.imageAlt.trim().length < 3;

  const save = async () => {
    if (!form.name.trim() || altMissing || saving) return;
    const base = {
      name: form.name.trim(),
      state: form.state.trim() || null,
      aliases: form.aliases.split(",").map((a) => a.trim()).filter(Boolean),
      featured: form.featured,
      sortOrder: Number(form.sortOrder) || 0,
    };
    try {
      const city = editing
        ? await update.mutateAsync({ id: editing.id, ...base, ...(file ? {} : { imageAlt: form.imageAlt.trim() || null, imageCredit: form.imageCredit.trim() || null, imageSourceUrl: form.imageSourceUrl.trim() || null, imageLicence: form.imageLicence.trim() || null }) })
        : await create.mutateAsync(base);
      if (file) {
        await upload.mutateAsync({ id: city.id, file, imageAlt: form.imageAlt.trim(), imageCredit: form.imageCredit.trim(), imageSourceUrl: form.imageSourceUrl.trim(), imageLicence: form.imageLicence.trim() });
      }
      toast.success(editing ? "City updated" : "City added");
      setDialogOpen(false);
    } catch (e) {
      toast.error(message(e, "Could not save city"));
    }
  };

  const onArchive = async (c: PlatformCity) => {
    const ok = await confirm({ title: `Archive ${c.name}?`, description: "It disappears from the homepage city tiles. Events in this city are not affected, and you can restore it later.", confirmLabel: "Archive city" });
    if (!ok) return;
    archive.mutate(c.id, { onSuccess: () => toast.success("City archived"), onError: (e) => toast.error(message(e, "Could not archive city")) });
  };

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Cities" />
      <PageHeader
        title="Cities"
        description="Landmark photos shown on the homepage city tiles. Use a photo of the city itself, never an event photo."
        actions={<Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" />Add city</Button>}
      />

      <Card>
        <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input aria-label="Search cities" className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search name, slug or state..." />
          </div>
          <label className="flex items-center gap-2 whitespace-nowrap text-sm">
            <Checkbox aria-label="Show archived cities" checked={showArchived} onCheckedChange={(v) => setShowArchived(v === true)} />
            Show archived
          </label>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}</div>
      ) : isError ? (
        <Card><CardContent className="flex flex-col items-center gap-3 py-12 text-center">
          <p role="alert" className="text-destructive-ink">{message(error, "Failed to load cities")}</p>
          <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>Try again</Button>
        </CardContent></Card>
      ) : cities.length === 0 ? (
        <Card><CardContent className="py-12 text-center text-muted-foreground">{search ? "No cities match your search." : "No cities yet. Add one to show it on the homepage."}</CardContent></Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cities.map((c) => (
            <Card key={c.id}><CardContent className="flex gap-3 p-4">
              {c.imageSmallUrl ? (
                <img src={c.imageSmallUrl} alt={c.imageAlt ?? ""} className="h-24 w-20 shrink-0 rounded-lg object-cover" loading="lazy" />
              ) : (
                <div className="flex h-24 w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-lg bg-muted text-center text-xs text-muted-foreground"><ImageIcon className="h-5 w-5" aria-hidden="true" />No photo</div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">{c.name}</p>
                  {!c.active && <Badge variant="secondary">Archived</Badge>}
                  {c.featured && <Badge variant="outline">Featured</Badge>}
                </div>
                <p className="truncate text-xs text-muted-foreground">{[c.state, c.slug].filter(Boolean).join(" · ")}</p>
                {c.imageCredit && <p className="truncate text-xs text-muted-foreground">Photo: {c.imageCredit}</p>}
                <div className="mt-2 flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => openEdit(c)}><Pencil className="mr-1.5 h-3.5 w-3.5" />Edit</Button>
                  {c.active
                    ? <Button variant="ghost" size="sm" onClick={() => void onArchive(c)}><Archive className="mr-1.5 h-3.5 w-3.5" />Archive</Button>
                    : <Button variant="ghost" size="sm" onClick={() => update.mutate({ id: c.id, active: true }, { onSuccess: () => toast.success("City restored"), onError: (e) => toast.error(message(e, "Could not restore city")) })}><RotateCcw className="mr-1.5 h-3.5 w-3.5" />Restore</Button>}
                </div>
              </div>
            </CardContent></Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={(o) => { if (!saving) setDialogOpen(o); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : "Add city"}</DialogTitle>
            <DialogDescription>Aliases are other spellings that appear in event data, for example Bangalore for Bengaluru.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2"><Label htmlFor="city-name">Name</Label><Input id="city-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={80} /></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="city-state">State</Label><Input id="city-state" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} maxLength={80} /></div>
              <div className="space-y-2"><Label htmlFor="city-order">Sort order</Label><Input id="city-order" type="number" min={0} value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })} /></div>
            </div>
            <div className="space-y-2"><Label htmlFor="city-aliases">Aliases (comma separated)</Label><Input id="city-aliases" value={form.aliases} onChange={(e) => setForm({ ...form, aliases: e.target.value })} /></div>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={form.featured} onCheckedChange={(v) => setForm({ ...form, featured: v === true })} aria-label="Featured city" />Featured</label>

            <fieldset className="space-y-3 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">Landmark photo</legend>
              <div className="space-y-2">
                <Label htmlFor="city-image">{editing?.imageUrl ? "Replace photo (JPG, PNG or WebP, portrait works best)" : "Upload photo (JPG, PNG or WebP, portrait works best)"}</Label>
                <Input id="city-image" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="city-alt">Alt text (describe the place){file ? " *" : ""}</Label>
                <Input id="city-alt" value={form.imageAlt} onChange={(e) => setForm({ ...form, imageAlt: e.target.value })} maxLength={200} aria-invalid={altMissing} placeholder="Gateway of India in Mumbai at sunset" />
                {altMissing && <p role="alert" className="text-xs text-destructive-ink">Alt text is required with a new photo.</p>}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2"><Label htmlFor="city-credit">Photographer</Label><Input id="city-credit" value={form.imageCredit} onChange={(e) => setForm({ ...form, imageCredit: e.target.value })} maxLength={120} /></div>
                <div className="space-y-2"><Label htmlFor="city-licence">Licence</Label><Input id="city-licence" value={form.imageLicence} onChange={(e) => setForm({ ...form, imageLicence: e.target.value })} maxLength={120} placeholder="Unsplash License" /></div>
              </div>
              <div className="space-y-2"><Label htmlFor="city-source">Source link</Label><Input id="city-source" type="url" value={form.imageSourceUrl} onChange={(e) => setForm({ ...form, imageSourceUrl: e.target.value })} maxLength={300} placeholder="https://unsplash.com/photos/..." /></div>
            </fieldset>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void save()} disabled={saving || !form.name.trim() || altMissing}>{saving ? "Saving…" : "Save city"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
