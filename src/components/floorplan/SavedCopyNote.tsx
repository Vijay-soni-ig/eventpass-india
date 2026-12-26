import { WifiOff } from "lucide-react";
import { formatDateTime } from "@/lib/dateFormat";
import { useOnline } from "@/lib/offlineMap";

/**
 * Says that what is shown is a copy kept on this device, and how old it is; nothing while it is live. The wrapper stays
 * in the page, so a screen reader hears the message when it appears.
 */
export function SavedCopyNote({ from, what, hint }: {
  /** The time the copy is from (ms); null while live. */
  from: number | null;
  what: "map" | "page";
  /** What still works, or does not, without internet. */
  hint: string;
}) {
  const online = useOnline();
  return (
    <div role="status" className={from === null ? "sr-only" : undefined}>
      {from !== null && (
        <p className="flex items-start gap-2 rounded-lg bg-warning/10 px-4 py-2 text-sm text-warning-ink">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {online ? `Could not get the latest ${what}. This is the one` : `No internet right now. This is the ${what}`} from {formatDateTime(from)}. {hint}
          </span>
        </p>
      )}
    </div>
  );
}
