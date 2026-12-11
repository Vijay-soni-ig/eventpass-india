import { useState } from "react";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const NOTE_LIMIT = 500;

interface RejectApplicationDialogProps {
  /** The business being turned down; the dialog is open while this is set. */
  businessName: string | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (reviewNote: string) => void;
  /** What turning them down means for them; the default fits an exhibition. */
  consequence?: string;
}

/**
 * Turning an exhibitor down cannot be undone from here, and the exhibitor is told about it, so
 * the organizer confirms first and can say why. The note is shown to the exhibitor on their
 * bookings and in the notification.
 */
export function RejectApplicationDialog({
  businessName,
  pending,
  onCancel,
  onConfirm,
  consequence = "They will be told their application was not approved, and they cannot book a stall for this exhibition.",
}: RejectApplicationDialogProps) {
  const [note, setNote] = useState("");
  const open = businessName !== null;

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) { setNote(""); onCancel(); } }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reject {businessName ?? "this application"}?</AlertDialogTitle>
          <AlertDialogDescription>
            {consequence}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <Label htmlFor="reject-note">Reason for the exhibitor <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Textarea
            id="reject-note"
            rows={3}
            maxLength={NOTE_LIMIT}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="For example: all food and beverage spaces are already allocated."
            aria-describedby="reject-note-help"
          />
          <p id="reject-note-help" className="text-xs text-muted-foreground">
            Shown to the exhibitor with the decision. {note.length}/{NOTE_LIMIT}
          </p>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Keep application</AlertDialogCancel>
          <Button variant="destructive" disabled={pending} onClick={() => onConfirm(note)}>
            {pending ? "Rejecting..." : "Reject application"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
