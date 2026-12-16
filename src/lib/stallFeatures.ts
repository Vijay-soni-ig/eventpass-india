/** Facility tags an organizer can put on a stall. Keep in step with STALL_FEATURES in server/src/lib/stallRules.ts. */
export const STALL_FEATURES = ["two_sides_open", "near_entrance", "power", "water", "internet"] as const;
export type StallFeature = (typeof STALL_FEATURES)[number];

export const STALL_FEATURE_LABELS: Record<StallFeature, string> = {
  two_sides_open: "Open on two sides",
  near_entrance: "Near the entrance",
  power: "Power point",
  water: "Water connection",
  internet: "Internet",
};

/** Labels for the tags we know, in the standard order; unknown tags from a newer server are ignored. */
export function stallFeatureLabels(features: readonly string[] | null | undefined): string[] {
  const have = new Set(features ?? []);
  return STALL_FEATURES.filter((f) => have.has(f)).map((f) => STALL_FEATURE_LABELS[f]);
}
