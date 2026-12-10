import { cn } from "@/lib/utils";

type StatusType = "live" | "draft" | "paused" | "completed" | "approved" | "pending" | "suspended" | "sold" | "reserved" | "available" | "active" | "invited" | "verified" | "refunded" | "partially_refunded" | "trialing" | "expired" | "cancelled" | "inactive" | "open" | "in_progress" | "waiting_customer" | "resolved" | "closed" | "urgent" | "high" | "medium" | "low" | "paid" | "failed" | "created" | "checked_in" | "overdue" | "applied" | "rejected" | "stall_pending" | "stall_reserved" | "payment_pending" | "confirmed";

const statusStyles: Record<StatusType, string> = {
  live: "bg-success/20 text-success-ink border-success/30",
  approved: "bg-success/20 text-success-ink border-success/30",
  verified: "bg-success/20 text-success-ink border-success/30",
  active: "bg-success/20 text-success-ink border-success/30",
  sold: "bg-success/20 text-success-ink border-success/30",
  paid: "bg-success/20 text-success-ink border-success/30",
  checked_in: "bg-success/20 text-success-ink border-success/30",
  completed: "bg-muted text-muted-foreground border-muted",
  draft: "bg-secondary text-secondary-foreground border-secondary",
  invited: "bg-secondary text-secondary-foreground border-secondary",
  paused: "bg-warning/20 text-warning-ink border-warning/30",
  pending: "bg-warning/20 text-warning-ink border-warning/30",
  created: "bg-warning/20 text-warning-ink border-warning/30",
  reserved: "bg-warning/20 text-warning-ink border-warning/30",
  failed: "bg-destructive/20 text-destructive-ink border-destructive/30",
  suspended: "bg-destructive/20 text-destructive-ink border-destructive/30",
  refunded: "bg-secondary text-secondary-foreground border-secondary",
  cancelled: "bg-destructive/20 text-destructive-ink border-destructive/30",
  expired: "bg-destructive/20 text-destructive-ink border-destructive/30",
  available: "bg-info/10 text-info-ink border-info/30",
  trialing: "bg-info/10 text-info-ink border-info/30",
  partially_refunded: "bg-warning/20 text-warning-ink border-warning/30",
  inactive: "bg-muted text-muted-foreground border-muted",
  open: "bg-info/10 text-info-ink border-info/30",
  in_progress: "bg-warning/20 text-warning-ink border-warning/30",
  waiting_customer: "bg-accent/15 text-accent-foreground border-accent/30",
  resolved: "bg-success/20 text-success-ink border-success/30",
  closed: "bg-muted text-muted-foreground border-muted",
  urgent: "bg-destructive/20 text-destructive-ink border-destructive/30",
  overdue: "bg-destructive/20 text-destructive-ink border-destructive/30",
  high: "bg-warning/20 text-warning-ink border-warning/30",
  medium: "bg-info/10 text-info-ink border-info/30",
  low: "bg-muted text-muted-foreground border-muted",
  // Exhibitor participation: needs review, then stall and payment steps, then confirmed.
  applied: "bg-warning/20 text-warning-ink border-warning/30",
  stall_pending: "bg-info/10 text-info-ink border-info/30",
  stall_reserved: "bg-info/10 text-info-ink border-info/30",
  payment_pending: "bg-warning/20 text-warning-ink border-warning/30",
  confirmed: "bg-success/20 text-success-ink border-success/30",
  rejected: "bg-destructive/20 text-destructive-ink border-destructive/30",
};

interface StatusBadgeProps {
  status: string;
  className?: string;
  /** Override the displayed text while `status` still selects the color — for underscored values like "in_progress" that should read as "In progress". */
  label?: string;
}

export function StatusBadge({ status, className, label }: StatusBadgeProps) {
  const style = statusStyles[status as StatusType] ?? "bg-muted text-muted-foreground border-muted";
  return (
    <span
      className={cn(
        "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border",
        !label && "capitalize",
        style,
        className
      )}
    >
      {label ?? status.replace(/_/g, " ")}
    </span>
  );
}
