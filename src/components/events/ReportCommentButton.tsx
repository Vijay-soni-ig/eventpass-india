import { useState } from "react";
import { Flag } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/apiClient";

const REPORT_REASONS = [
  { value: "offensive", label: "Offensive, hateful or abusive" },
  { value: "personal", label: "Shares someone's personal details" },
  { value: "spam", label: "Spam or advertising" },
  { value: "fake", label: "Looks fake or not from someone who went" },
  { value: "other", label: "Something else" },
] as const;

/** A quiet "Report" link under a comment shown on an event page. Signed-out visitors are sent to sign in and come back. */
export function ReportCommentButton({ feedbackId, author, returnTo }: { feedbackId: string; author: string; returnTo: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string>("");
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);

  const start = () => {
    if (!user) {
      toast.error("Please sign in to report a comment");
      navigate(`/auth?redirect=${encodeURIComponent(returnTo)}`);
      return;
    }
    setOpen(true);
  };

  const send = async () => {
    if (!reason || sending) return;
    setSending(true);
    try {
      await api.post("/api/event-feedback-reports", { feedbackId, reason, ...(details.trim() ? { details: details.trim() } : {}) });
      toast.success("Thanks, we will look into this comment.");
      setOpen(false);
      setReason("");
      setDetails("");
    } catch {
      toast.error("Couldn't send your report. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Button type="button" variant="link" size="sm" className="h-auto gap-1.5 p-0 text-xs text-muted-foreground" onClick={start}>
        <Flag className="h-3.5 w-3.5" aria-hidden="true" />Report<span className="sr-only"> comment by {author}</span>
      </Button>
      <Dialog open={open} onOpenChange={(next) => !sending && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Report this comment</DialogTitle>
            <DialogDescription>Tell us what is wrong. Our team reviews every report, and neither the organizer nor the person who wrote it is told who sent it.</DialogDescription>
          </DialogHeader>
          <RadioGroup value={reason} onValueChange={setReason} className="gap-2" aria-label="Reason for the report">
            {REPORT_REASONS.map((item) => (
              <div key={item.value} className="flex items-center gap-2">
                <RadioGroupItem id={`comment-report-${feedbackId}-${item.value}`} value={item.value} />
                <Label htmlFor={`comment-report-${feedbackId}-${item.value}`} className="font-normal">{item.label}</Label>
              </div>
            ))}
          </RadioGroup>
          <div className="space-y-1.5">
            <Label htmlFor={`comment-report-details-${feedbackId}`}>More details (optional)</Label>
            <Textarea id={`comment-report-details-${feedbackId}`} value={details} maxLength={1000} onChange={(event) => setDetails(event.target.value)} rows={3} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={sending}>Cancel</Button>
            <Button type="button" onClick={() => void send()} disabled={!reason || sending}>{sending ? "Sending..." : "Send report"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
