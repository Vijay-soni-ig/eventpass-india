import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Camera, Download, MoreHorizontal, NotebookPen, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import Footer from "@/components/layout/Footer";
import Header from "@/components/layout/Header";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { loadPhoto, useAddPhotos, useDeletePhoto, useDeleteRecord, useMyExpo, usePhotoUrl, useRemoveStall, useSaveStall, type ExpoRecord, type ExpoRecordStall } from "@/hooks/useMyExpo";
import { ApiError } from "@/lib/apiClient";
import { formatEventDays } from "@/lib/eventDates";
import { buildExpoRecordHtml } from "@/lib/expoRecordFile";
import { formatMoney } from "@/lib/money";

const errorText = (err: unknown) => (err instanceof Error ? err.message : "We couldn't save that. Please try again.");
const failed = { onError: (err: unknown) => { toast.error(errorText(err)); } };

function Photo({ id, of, onOpen }: { id: string; of: string; onOpen: (url: string) => void }) {
  const { url, isError } = usePhotoUrl(id);
  if (isError) return <span className="flex h-24 w-24 items-center justify-center rounded-lg bg-muted p-2 text-center text-xs text-muted-foreground">Can't show this photo</span>;
  if (!url) return <Skeleton className="h-24 w-24 rounded-lg" />;
  return <button type="button" onClick={() => onOpen(url)} aria-label={`Open the photo from ${of}`} className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><img src={url} alt="" className="h-24 w-24 rounded-lg object-cover" /></button>;
}

function NoteDialog({ eventId, stall, onClose }: { eventId: string; stall: ExpoRecordStall; onClose: () => void }) {
  const save = useSaveStall(eventId);
  const [note, setNote] = useState(stall.note ?? "");
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate({ businessId: stall.businessId, note }, { onSuccess: onClose }); };
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="break-words">{stall.companyName}</DialogTitle><DialogDescription>Only you see this note.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="stall-note">Your note</Label>
            <Textarea id="stall-note" rows={5} maxLength={1000} value={note} placeholder="For example: spoke to Ravi, price for 500 pieces by Friday" onChange={(event) => setNote(event.target.value)} />
          </div>
          {save.isError && <p role="alert" className="text-sm text-destructive-ink">{errorText(save.error)}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving..." : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StallCard({ eventId, stall, maxPhotos }: { eventId: string; stall: ExpoRecordStall; maxPhotos: number }) {
  const addPhotos = useAddPhotos(eventId);
  const deletePhoto = useDeletePhoto(eventId);
  const remove = useRemoveStall(eventId);
  const confirm = useConfirm();
  const picker = useRef<HTMLInputElement>(null);
  const [writing, setWriting] = useState(false);
  const [open, setOpen] = useState<{ id: string; url: string } | null>(null);
  const room = maxPhotos - stall.photos.length;

  const pick = (files: FileList | null) => {
    const chosen = Array.from(files ?? []);
    if (picker.current) picker.current.value = "";
    if (chosen.length === 0) return;
    if (chosen.length > room) toast.message(`You can keep ${maxPhotos} photos per stall. We take the first ${room}.`);
    addPhotos.mutate({ businessId: stall.businessId, files: chosen.slice(0, room) }, failed);
  };
  const takeOut = async () => {
    if (await confirm({ title: `Remove ${stall.companyName}?`, description: "Your note and photos of this stall are deleted.", confirmLabel: "Remove", destructive: true })) remove.mutate(stall.businessId, failed);
  };
  const dropPhoto = async () => {
    if (!open || !(await confirm({ title: "Delete this photo?", description: "It can't be brought back.", confirmLabel: "Delete photo", destructive: true }))) return;
    deletePhoto.mutate(open.id, failed);
    setOpen(null);
  };
  const facts = [stall.stallCodes.length > 0 ? `Stall ${stall.stallCodes.join(", ")}` : null, stall.stamped ? "Stamp collected" : null, stall.scanned ? "They scanned your ticket" : null].filter(Boolean).join(" · ");

  return (
    <li className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-start gap-3">
        {stall.logoUrl && <img src={stall.logoUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg border border-border bg-white object-contain" />}
        <div className="min-w-0 flex-1">
          <h2 className="break-words font-semibold">{stall.hasPage ? <Link to={`/exhibitor-directory/${stall.businessId}`} className="hover:underline">{stall.companyName}</Link> : stall.companyName}</h2>
          {facts && <p className="text-sm text-muted-foreground">{facts}</p>}
          {stall.orders.map((order) => <Link key={order.id} to={`/stall/order/${order.id}`} className="block text-sm text-primary hover:underline">Order {order.number}, {formatMoney(order.total)}</Link>)}
          {(stall.website || stall.brochureUrl) && (
            <p className="flex flex-wrap gap-x-4">
              {stall.brochureUrl && <a href={stall.brochureUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm text-primary hover:underline">Brochure (PDF)</a>}
              {stall.website && <a href={stall.website} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-11 items-center text-sm text-primary hover:underline">Website</a>}
            </p>
          )}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-11 w-11 shrink-0" aria-label={`More for ${stall.companyName}`}><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end"><DropdownMenuItem onClick={() => void takeOut()}>Remove this stall</DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>
      </div>
      {stall.note && <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 text-sm">{stall.note}</p>}
      {stall.photos.length > 0 && <div className="flex flex-wrap gap-2">{stall.photos.map((id) => <Photo key={id} id={id} of={stall.companyName} onOpen={(url) => setOpen({ id, url })} />)}</div>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setWriting(true)} aria-label={`${stall.note ? "Change the note" : "Write a note"} for ${stall.companyName}`}><NotebookPen className="mr-2 h-4 w-4" aria-hidden="true" />{stall.note ? "Change note" : "Write a note"}</Button>
        {room > 0 && <Button variant="outline" disabled={addPhotos.isPending} onClick={() => picker.current?.click()} aria-label={`Add photos for ${stall.companyName}`}><Camera className="mr-2 h-4 w-4" aria-hidden="true" />{addPhotos.isPending ? "Adding..." : "Add photos"}</Button>}
        <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" aria-label={`Photos of ${stall.companyName}`} onChange={(event) => pick(event.target.files)} />
      </div>
      {writing && <NoteDialog eventId={eventId} stall={stall} onClose={() => setWriting(false)} />}
      {open && (
        <Dialog open onOpenChange={(next) => !next && setOpen(null)}>
          <DialogContent className="max-w-2xl">
            <DialogHeader><DialogTitle className="break-words">{stall.companyName}</DialogTitle><DialogDescription className="sr-only">Your photo</DialogDescription></DialogHeader>
            <img src={open.url} alt={`Your photo from ${stall.companyName}`} className="mx-auto max-h-[65dvh] rounded-lg object-contain" />
            <DialogFooter><Button variant="outline" onClick={() => void dropPhoto()}>Delete photo</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </li>
  );
}

function AddStallDialog({ record, onClose }: { record: ExpoRecord; onClose: () => void }) {
  const add = useSaveStall(record.event.id);
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase();
  const found = record.others.filter((other) => !words || `${other.companyName} ${other.stallCodes.join(" ")}`.toLowerCase().includes(words));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Add a stall</DialogTitle><DialogDescription>Pick a stall you visited or want to visit.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search by name or stall number" placeholder="Name or stall number" className="pl-9" />
          </div>
          {found.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">{record.others.length === 0 ? (record.stalls?.length ? "There are no more stalls to add." : "This event has no stalls to add yet.") : "No stall with that name or number."}</p> : (
            <ul className="max-h-[50dvh] divide-y divide-border overflow-y-auto">
              {found.slice(0, 50).map((other) => (
                <li key={other.businessId}>
                  <button type="button" disabled={add.isPending} className="flex min-h-12 w-full items-center justify-between gap-3 px-1 py-2 text-left hover:bg-muted/50" onClick={() => add.mutate({ businessId: other.businessId }, { onSuccess: onClose, ...failed })}>
                    <span className="min-w-0 break-words font-medium">{other.companyName}</span>
                    <span className="shrink-0 text-sm text-muted-foreground">{other.stallCodes.join(", ")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const asDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** What a visitor keeps from one expo: the stalls they visited, with their own notes and photos. */
export default function MyExpo() {
  const { eventId } = useParams();
  const { data: record, isLoading, error, refetch } = useMyExpo(eventId);
  const wipe = useDeleteRecord(eventId ?? "");
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);

  const page = (content: ReactNode) => (
    <div className="flex min-h-screen flex-col bg-background">
      <SeoHead title="My expo record | ExhibitTix" robots="noindex, nofollow" />
      <Header />
      <main className="container mx-auto w-full max-w-2xl flex-1 px-4 py-8">{content}</main>
      <Footer />
    </div>
  );
  if (isLoading) return page(<Skeleton className="h-80 w-full" />);
  if (error instanceof ApiError && error.status === 404) return page(<EmptyState icon={NotebookPen} title="No record here" description="You need a ticket for this event to keep a record of it." action={<Button asChild><Link to="/my-tickets">My tickets</Link></Button>} />);
  if (!record) return page(<ErrorState description="Couldn't load your record." onRetry={() => void refetch()} />);

  const download = async () => {
    setSaving(true);
    try {
      const photos = new Map<string, string>();
      // A few at a time: a phone in a full hall has little memory and little signal.
      for (const id of record.stalls.flatMap((stall) => stall.photos)) photos.set(id, await asDataUrl(await loadPhoto(id)));
      const url = URL.createObjectURL(new Blob([buildExpoRecordHtml(record, photos)], { type: "text/html" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${record.event.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "expo"}-record.html`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch { toast.error("We couldn't get all your photos. Please try again."); } finally { setSaving(false); }
  };
  const deleteAll = async () => {
    const sure = await confirm({ title: "Delete your whole record?", description: "Your stalls, notes and photos of this expo are deleted and can't be brought back. Your ticket stays.", confirmLabel: "Delete everything", cancelLabel: "Keep it", destructive: true });
    if (sure) wipe.mutate(undefined, { onSuccess: () => toast.success("Your record is deleted."), ...failed });
  };

  return page(
    <div className="space-y-6">
      <div className="space-y-2">
        <Link to="/my-tickets" className="inline-flex min-h-11 items-center gap-2 text-sm text-primary hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden="true" />My tickets</Link>
        <h1 className="font-display text-3xl font-semibold">My expo record</h1>
        <p className="break-words text-muted-foreground">{[record.event.title, formatEventDays(record.event.startDate, record.event.endDate)].filter(Boolean).join(" · ")}</p>
      </div>
      {record.stalls.length === 0 ? (
        <EmptyState icon={NotebookPen} title="Remember the stalls you liked" description="Add a stall and keep a note or a photo of it. Stamps and orders come in by themselves. Only you see this." action={<Button onClick={() => setAdding(true)}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add a stall</Button>} />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setAdding(true)}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add a stall</Button>
            <Button variant="outline" disabled={saving} onClick={() => void download()}><Download className="mr-2 h-4 w-4" aria-hidden="true" />{saving ? "Getting your photos..." : "Download"}</Button>
          </div>
          <ul className="space-y-4" aria-label="Stalls">{record.stalls.map((stall) => <StallCard key={stall.businessId} eventId={record.event.id} stall={stall} maxPhotos={record.maxPhotos} />)}</ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-sm text-muted-foreground">Only you see your notes and photos.</p>
            <Button variant="ghost" disabled={wipe.isPending} onClick={() => void deleteAll()}>Delete everything</Button>
          </div>
        </>
      )}
      {adding && <AddStallDialog record={record} onClose={() => setAdding(false)} />}
    </div>,
  );
}
