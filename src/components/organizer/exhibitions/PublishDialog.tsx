import { useState } from "react";
import { CheckCircle2, AlertTriangle } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { Exhibition } from "@/types/exhibitor";

export interface ReadinessItem {
  key: string;
  label: string;
  done: boolean;
  hint: string;
}

/** What an organizer should have in place before visitors can see the exhibition. */
export function getExhibitionReadiness(exhibition: Exhibition): ReadinessItem[] {
  return [
    { key: "dates", label: "Start and end dates", done: Boolean(exhibition.startDate && exhibition.endDate), hint: "Add dates in Details" },
    { key: "venue", label: "Venue and city", done: Boolean(exhibition.venue?.trim() && exhibition.city?.trim()), hint: "Add the venue in Details" },
    { key: "description", label: "Description", done: Boolean(exhibition.description?.trim()), hint: "Describe the event in Content" },
    { key: "cover", label: "Cover image", done: Boolean(exhibition.coverImageUrl), hint: "Upload a cover image in Content" },
    { key: "tickets", label: "At least one ticket type", done: (exhibition.ticketTypes?.length ?? 0) > 0, hint: "Create tickets in Tickets" },
    { key: "refund", label: "Refund policy", done: Boolean(exhibition.refundPolicy?.trim()), hint: "Set a refund policy in Details" },
  ];
}

interface PublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  exhibition: Exhibition;
  mode: "publish" | "unpublish";
  pending: boolean;
  onConfirm: () => void;
}

export function PublishDialog({ open, onOpenChange, exhibition, mode, pending, onConfirm }: PublishDialogProps) {
  const [acknowledged, setAcknowledged] = useState(false);
  const items = getExhibitionReadiness(exhibition);
  const missing = items.filter((item) => !item.done);
  const publishing = mode === "publish";

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) setAcknowledged(false); onOpenChange(next); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{publishing ? `Publish ${exhibition.name}?` : `Unpublish ${exhibition.name}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {publishing
              ? "Publishing makes this exhibition visible to visitors and exhibitors. Check the list below first."
              : "Unpublishing hides it from visitors. Existing bookings and tickets are kept."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {publishing && (
          <ul className="space-y-2 text-sm" aria-label="Publish readiness checklist">
            {items.map((item) => (
              <li key={item.key} className="flex items-start gap-2">
                {item.done
                  ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success-ink" aria-hidden="true" />
                  : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning-ink" aria-hidden="true" />}
                <span>
                  {item.label}
                  <span className="sr-only">{item.done ? " — done" : " — missing"}</span>
                  {!item.done && <span className="block text-muted-foreground">{item.hint}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {publishing && missing.length > 0 && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
            <span>I understand {missing.length} item{missing.length === 1 ? " is" : "s are"} incomplete and want to publish anyway.</span>
          </label>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button
            onClick={onConfirm}
            disabled={pending || (publishing && missing.length > 0 && !acknowledged)}
            variant={publishing ? "default" : "destructive"}
          >
            {publishing ? "Publish" : "Unpublish"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
