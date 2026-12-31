import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, Video } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api, ApiError } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";
import { formatEventRange } from "@/lib/eventKpis";
import { formatPlace } from "@/lib/place";
import { useMyRegistrations, type MyRegistration } from "@/hooks/useMyRegistrations";

const BADGE = {
  PENDING: { status: "pending", label: "Awaiting approval" },
  CONFIRMED: { status: "verified", label: "Registered" },
  WAITLISTED: { status: "reserved", label: "On the waitlist" },
  CANCELLED: { status: "suspended", label: "Cancelled" },
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

function eventHasEnded(event: MyRegistration["event"]) {
  const last = event.endDate ?? event.startDate;
  if (!last) return false;
  const day = new Date(last);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) + DAY_MS <= Date.now();
}

/** Event registrations (free "I'm coming" sign-ups) with a way to cancel the ones still open. Hidden when there are none. */
export function MyRegistrations() {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const query = useMyRegistrations();
  const cancel = useMutation({
    mutationFn: (id: string) => api.post(`/api/registrations/${id}/cancel`),
    onSuccess: () => {
      toast.success("Your registration was cancelled");
      void queryClient.invalidateQueries({ queryKey: ["my-registrations"] });
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : "Unable to cancel your registration"),
  });

  const open = (query.data?.registrations ?? []).filter((row) => row.status !== "CANCELLED" && !eventHasEnded(row.event));
  if (!open.length) return null;

  const onCancel = async (row: MyRegistration) => {
    const ok = await confirm({
      title: "Cancel your registration?",
      description: `You will give up your spot at ${row.event.title}. You can register again later if spots remain.`,
      confirmLabel: "Cancel registration",
      cancelLabel: "Keep my spot",
      destructive: true,
    });
    if (ok) cancel.mutate(row.id);
  };

  return (
    <section className="mb-8" aria-labelledby="my-registrations-heading">
      <h2 id="my-registrations-heading" className="mb-3 flex items-center gap-2 font-display text-xl font-semibold"><CalendarCheck className="h-5 w-5" aria-hidden="true" />My registrations</h2>
      <div className="space-y-3">
        {open.map((row) => (
          <Card key={row.id}>
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <StatusBadge status={BADGE[row.status].status} label={BADGE[row.status].label} className="mb-2" />
                <p className="truncate font-medium"><Link className="hover:underline" to={`/event/${row.event.id}`}>{row.event.title}</Link></p>
                {row.event.startDate && <p className="text-sm">{formatEventRange(row.event.startDate, row.event.endDate)}</p>}
                {(row.event.venue || row.event.city) && <p className="text-sm">{formatPlace(row.event.venue, row.event.city)}</p>}
                <p className="text-sm text-muted-foreground">Registered {formatDateTime(row.registeredAt)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {row.event.onlineJoinUrl && <Button asChild size="sm"><a href={row.event.onlineJoinUrl} target="_blank" rel="noopener noreferrer"><Video className="mr-2 h-4 w-4" aria-hidden="true" />Join online</a></Button>}
                <Button variant="outline" size="sm" disabled={cancel.isPending} onClick={() => void onCancel(row)}>Cancel registration</Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}
