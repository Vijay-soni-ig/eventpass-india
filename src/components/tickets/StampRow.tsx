import { Check, UserPlus } from "lucide-react";
import { cn } from "@/lib/utils";

/** The pass itself: one round per stamp that is needed, filled in as they come. Read out as one sentence. */
export function StampRow({ stalls, invites, needed, className }: { stalls: number; invites: number; needed: number; className?: string }) {
  const have = Math.min(stalls + invites, needed);
  return (
    <div role="img" aria-label={`${have} of ${needed} stamps`} className={cn("flex flex-wrap gap-2", className)}>
      {Array.from({ length: needed }, (_, index) => {
        const filled = index < have;
        const fromFriend = filled && index >= Math.min(stalls, needed);
        return (
          <span key={index} className={cn("flex h-11 w-11 items-center justify-center rounded-full border-2 text-sm font-semibold", filled ? "border-primary bg-primary text-primary-foreground" : "border-dashed border-border text-muted-foreground")}>
            {!filled ? index + 1 : fromFriend ? <UserPlus className="h-5 w-5" /> : <Check className="h-5 w-5" />}
          </span>
        );
      })}
    </div>
  );
}
