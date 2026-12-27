import { useRef, useState } from "react";
import { Camera, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Label } from "@/components/ui/label";
import { useRemoveSeatPhoto, useUploadSeatPhoto } from "@/hooks/useEventSeats";
import { ApiError } from "@/lib/apiClient";
import { groupSeats, type PlacedSeat, type SeatLayout, type SeatPhoto } from "@/lib/seatMap";
import { prepareSeatPhoto, SeatingPlanError } from "@/lib/seatingPlanFile";
import { resolveAssetUrl } from "@/lib/utils";

/** As the server allows. */
const MOST = 30;
const FIELD = "h-10 rounded-md border border-input bg-background px-3 text-sm";
const errorText = (err: unknown) => (err instanceof ApiError || err instanceof SeatingPlanError ? err.message : "We couldn't save that. Please try again.");
const placeOf = (photo: SeatPhoto) => `${photo.section}${photo.row ? `, row ${photo.row}` : ""}`;

/** Real photos of the stage, taken from the seats. A buyer gets the one nearest to the chosen seat. */
export function SeatPhotos({ eventId, layout, placed }: { eventId: string; layout: SeatLayout; placed: PlacedSeat[] }) {
  const upload = useUploadSeatPhoto(eventId);
  const remove = useRemoveSeatPhoto(eventId);
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [section, setSection] = useState("");
  const [row, setRow] = useState("");
  const [reading, setReading] = useState(false);
  const sections = groupSeats(placed);
  const shown = sections.find((candidate) => candidate.section === section) ?? sections[0];
  if (!shown) return null;
  const shownRow = shown.rows.some((candidate) => candidate.row === row) ? row : "";
  const busy = reading || upload.isPending || remove.isPending;

  const add = async (file: File) => {
    setReading(true);
    try {
      await upload.mutateAsync({ ...(await prepareSeatPhoto(file)), section: shown.section, row: shownRow || null });
      toast.success(`Photo from ${shown.section}${shownRow ? `, row ${shownRow}` : ""} added.`);
    } catch (err) { toast.error(errorText(err)); }
    setReading(false);
  };
  const takeAway = async (photo: SeatPhoto) => {
    if (!(await confirm({ title: "Remove this photo?", description: `Buyers will no longer see the photo from ${placeOf(photo)}.`, confirmLabel: "Remove photo" }))) return;
    try { await remove.mutateAsync(photo.id); toast.success("Photo removed."); }
    catch (err) { toast.error(errorText(err)); }
  };

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="space-y-1">
        <p className="text-sm font-medium">Photos from the seats</p>
        <p className="text-sm text-muted-foreground">Sit down in the hall, take a photo of the stage and say where you sat. Buyers see the photo nearest to their seat next to the 3D view. One from the middle of each section is a good start.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1">
          <Label htmlFor="photo-section" className="text-sm">Section</Label>
          <select id="photo-section" value={shown.section} onChange={(event) => { setSection(event.target.value); setRow(""); }} className={`${FIELD} max-w-48`}>
            {sections.map((item) => <option key={item.section} value={item.section}>{item.section}</option>)}
          </select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="photo-row" className="text-sm">Row</Label>
          <select id="photo-row" value={shownRow} onChange={(event) => setRow(event.target.value)} className={FIELD}>
            <option value="">Not sure</option>
            {shown.rows.map((item) => <option key={item.row} value={item.row}>{item.row}</option>)}
          </select>
        </div>
        <Button type="button" variant="outline" disabled={busy || layout.photos.length >= MOST} onClick={() => input.current?.click()}><Camera className="mr-2 h-4 w-4" aria-hidden="true" />{busy ? "Working..." : "Add a photo"}</Button>
        <input ref={input} type="file" className="hidden" aria-label="Photo from a seat" accept="image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void add(file); }} />
      </div>
      {layout.photos.length >= MOST && <p className="text-sm text-muted-foreground">You have {MOST} photos, the most a hall can have. Remove one to add another.</p>}
      {layout.photos.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {layout.photos.map((photo) => (
            <li key={photo.id} className="space-y-1">
              <img src={resolveAssetUrl(photo.url)} alt={`The stage from ${placeOf(photo)}`} loading="lazy" className="aspect-video w-full rounded-md border object-cover" />
              <div className="flex items-center justify-between gap-1">
                <span className="min-w-0 break-words text-sm">{placeOf(photo)}</span>
                <Button type="button" size="icon" variant="ghost" className="h-9 w-9 shrink-0" aria-label={`Remove the photo from ${placeOf(photo)}`} disabled={busy} onClick={() => void takeAway(photo)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
