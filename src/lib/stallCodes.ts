const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * One order for stall codes everywhere: numbers inside codes compare as numbers (S-2 before S-10), letters ignore
 * case, codes that differ only in zero-padding (S-1, S-01, S-001) go shortest first instead of in arbitrary order,
 * and stalls without a code go last.
 */
export function compareStallCodes(a: string | null | undefined, b: string | null | undefined): number {
  const left = a?.trim() || null;
  const right = b?.trim() || null;
  if (!left || !right) return left ? -1 : right ? 1 : 0;
  return collator.compare(left, right) || left.length - right.length || (left < right ? -1 : left > right ? 1 : 0);
}

/** A copy of `items` in stall-code order. */
export function sortByStallCode<T extends { code?: string | null }>(items: readonly T[]): T[] {
  return [...items].sort((x, y) => compareStallCodes(x.code, y.code));
}
