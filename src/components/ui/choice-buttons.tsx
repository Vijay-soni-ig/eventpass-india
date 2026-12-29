import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** A few numbers to pick from, as buttons. A saved value that is not one of them is offered too. */
export function ChoiceButtons({ label, options, value, onChange, suffix = "" }: { label: string; options: number[]; value: number; onChange: (value: number) => void; suffix?: string }) {
  const all = options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {all.map((option) => (
          <Button key={option} type="button" variant="outline" aria-pressed={option === value} className={cn("h-11 min-w-14", option === value && "border-primary bg-primary/10 text-primary hover:bg-primary/10")} onClick={() => onChange(option)}>{option}{suffix}</Button>
        ))}
      </div>
    </div>
  );
}
