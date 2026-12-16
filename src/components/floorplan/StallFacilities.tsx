import type { PublicStallSummary } from "@/hooks/usePublicExhibitions";
import { stallFeatureLabels } from "@/lib/stallFeatures";

/** The facilities and note an organizer set on a stall, shown in the stall's details; renders nothing when there are none. */
export function StallFacilities({ stall }: { stall: Pick<PublicStallSummary, "features" | "note"> }) {
  const labels = stallFeatureLabels(stall.features);
  if (labels.length === 0 && !stall.note) return null;
  return (
    <div className="mt-2 space-y-1">
      {labels.length > 0 && (
        <ul className="flex flex-wrap gap-1" aria-label="Facilities">
          {labels.map((label) => (
            <li key={label} className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-foreground">
              {label}
            </li>
          ))}
        </ul>
      )}
      {stall.note && <p className="text-xs text-muted-foreground">{stall.note}</p>}
    </div>
  );
}
