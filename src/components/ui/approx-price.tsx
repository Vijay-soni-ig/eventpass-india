import { approximatePrice, RATES_AS_OF, useDisplayCurrency } from "@/lib/displayCurrency";

/**
 * "≈ $18.18" beside a rupee price when the visitor picked another display currency; nothing for
 * INR, free items or non-rupee amounts. Always secondary: the rupee amount is what is charged.
 */
export function ApproxPrice({ inr, className = "" }: { inr: number | null | undefined; className?: string }) {
  const code = useDisplayCurrency();
  const text = typeof inr === "number" ? approximatePrice(inr, code) : null;
  if (!text) return null;
  return (
    <span
      className={`ml-1.5 text-xs font-normal text-muted-foreground ${className}`}
      title={`Approximate. Prices are charged in Indian rupees (indicative rates, ${RATES_AS_OF}).`}
      data-testid="approx-price"
    >
      {text}
    </span>
  );
}
