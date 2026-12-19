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
import { PublishChecklist } from "@/components/organizer/PublishChecklist";
import { getExhibitionChecklist, summarizeChecklist } from "@/lib/publishChecklist";
import type { Exhibition } from "@/types/exhibitor";
import { useCanTakePaidOrders } from "@/hooks/useCanTakePaidOrders";

interface PublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  exhibition: Exhibition;
  mode: "publish" | "unpublish";
  pending: boolean;
  onConfirm: () => void;
}

export function PublishDialog({ open, onOpenChange, exhibition, mode, pending, onConfirm }: PublishDialogProps) {
  const canTakePaidOrders = useCanTakePaidOrders(exhibition.organizerId, open && mode === "publish" && (exhibition.ticketTypes ?? []).some((ticket) => Number(ticket.price) > 0));
  const items = getExhibitionChecklist(exhibition, canTakePaidOrders);
  const { missingRequired } = summarizeChecklist(items);
  const publishing = mode === "publish";
  // The server refuses to publish without these, so the button waits for them too.
  const blocked = publishing && missingRequired.length > 0;

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-h-[90vh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{publishing ? `Publish ${exhibition.name}?` : `Unpublish ${exhibition.name}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {!publishing
              ? "Unpublishing hides it from visitors. Existing bookings and tickets are kept."
              : blocked
                ? `Add ${missingRequired.map((item) => item.label.toLowerCase()).join(", ")} before publishing. Select an item to go straight to it.`
                : "Publishing makes this exhibition visible to visitors and exhibitors."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {publishing && <PublishChecklist variant="list" items={items} onNavigate={() => onOpenChange(false)} />}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button onClick={onConfirm} disabled={pending || blocked} variant={publishing ? "default" : "destructive"}>
            {publishing ? "Publish" : "Unpublish"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
