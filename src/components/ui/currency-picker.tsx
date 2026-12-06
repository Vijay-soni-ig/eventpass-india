import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DISPLAY_CURRENCIES, DISPLAY_CURRENCY_CODES, isDisplayCurrency, setDisplayCurrency, useDisplayCurrency } from "@/lib/displayCurrency";

/** Lets a visitor see approximate prices in their own currency. Checkout is always in INR. */
export function CurrencyPicker({ className = "", triggerClassName = "" }: { className?: string; triggerClassName?: string }) {
  const code = useDisplayCurrency();
  return (
    <div className={className}>
      <Select value={code} onValueChange={(value) => { if (isDisplayCurrency(value)) setDisplayCurrency(value); }}>
        <SelectTrigger className={triggerClassName} aria-label="Show approximate prices in">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {DISPLAY_CURRENCY_CODES.map((option) => (
            <SelectItem key={option} value={option}>{option} · {DISPLAY_CURRENCIES[option].label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="mt-1.5 text-xs opacity-70">Other currencies are approximate. You always pay in ₹ (INR).</p>
    </div>
  );
}
