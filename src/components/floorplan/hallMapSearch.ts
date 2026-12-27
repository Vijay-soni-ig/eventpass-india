import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import { hallNameOf } from "@/components/floorplan/hallPlaces";
import type { SearchableOption } from "@/lib/searchOptions";

/**
 * What a visitor can look for on the hall map: every stall with an exhibitor, in every hall, by company name, what they
 * exhibit or stall number. Companies are in name order; one with several stalls is listed once per stall, so each can be opened.
 */
export function hallSearchOptions(floorPlans: PublicFloorPlan[]): SearchableOption[] {
  const severalHalls = floorPlans.length > 1;
  const byText = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return floorPlans
    .flatMap((plan) =>
      plan.objects.flatMap(({ stall }) => {
        if (!stall.exhibitor) return [];
        const hall = severalHalls ? hallNameOf(plan) : null;
        return [{
          value: stall.id,
          label: stall.exhibitor.name,
          // The number as printed and without its dash, as people type both "A-12" and "A12".
          keywords: stall.code ? [stall.code, stall.code.replace(/[^\p{L}\p{N}]+/gu, "")] : [],
          related: stall.exhibitor.products?.split(",") ?? [],
          hint: [stall.code, hall].filter(Boolean).join(" · ") || undefined,
        }];
      })
    )
    .sort((a, b) => byText.compare(a.label, b.label) || byText.compare(a.hint ?? "", b.hint ?? ""));
}
