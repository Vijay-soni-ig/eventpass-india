import { Link } from "react-router-dom";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { BookingBlock } from "@/lib/exhibitorKyc";

interface BookingBlockedNoticeProps {
  block: BookingBlock | null;
  className?: string;
}

// Explains why Reserve / Pay are disabled. Renders nothing for a verified business.
export function BookingBlockedNotice({ block, className }: BookingBlockedNoticeProps) {
  if (!block) return null;
  return (
    <div role="status" className={cn("rounded-lg border border-warning/30 bg-warning/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3", className)}>
      <div className="flex items-start gap-3">
        <Lock className="w-4 h-4 mt-0.5 shrink-0 text-warning-ink" aria-hidden="true" />
        <div>
          <p className="text-sm font-medium text-foreground">{block.title}</p>
          <p className="text-xs text-muted-foreground">{block.message}</p>
        </div>
      </div>
      {block.actionPath && block.actionLabel && (
        <Button asChild variant="outline" size="sm" className="h-11 md:h-8 text-xs shrink-0">
          <Link to={block.actionPath}>{block.actionLabel}</Link>
        </Button>
      )}
    </div>
  );
}
