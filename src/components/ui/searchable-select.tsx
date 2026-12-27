import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { filterOptions, normalizeSearch, type SearchableOption } from "@/lib/searchOptions";

export interface SearchableSelectProps {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  loading?: boolean;
  /** When set, a first option with this label clears the choice (value ""), for example "All cities". */
  allLabel?: string;
  /** Most options drawn at once; a longer list is searched, never drawn in full. */
  limit?: number;
  /** Offer what was typed as a choice of its own when it is not in the list (a small town the list does not know). */
  allowCustom?: boolean;
  /** Show the current value as it is even when it is not in the list (older saved data); off by default for id-valued lists. */
  showUnknownValue?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}

/**
 * A dropdown you can type into. Opens a search box over the list, ranks matches (names that start with what you typed
 * first), ignores accents and case, and caps how many options are drawn so a list of thousands of cities stays fast.
 * Works with the keyboard (arrows, Enter, Escape) and screen readers (a combobox with a listbox).
 */
export function SearchableSelect({
  id,
  value,
  onValueChange,
  options,
  placeholder = "Select",
  searchPlaceholder = "Search...",
  emptyText = "Nothing found.",
  disabled,
  loading,
  allLabel,
  limit = 100,
  allowCustom = false,
  showUnknownValue = false,
  className,
  ...aria
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find((o) => o.value === value);
  const { options: shown, hidden } = useMemo(() => filterOptions(options, query, limit), [options, query, limit]);
  const typed = query.trim();
  // What was typed becomes a choice only when it is not already one of the options.
  const customChoice = allowCustom && typed.length > 0 && !options.some((o) => normalizeSearch(o.label) === normalizeSearch(typed)) ? typed : null;
  const display = selected?.label ?? (value && showUnknownValue ? value : allLabel && value === "" ? allLabel : placeholder);

  const choose = (next: string) => {
    onValueChange(next);
    setOpen(false);
    setQuery("");
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label={aria["aria-label"]}
          aria-invalid={aria["aria-invalid"]}
          disabled={disabled}
          className={cn("w-full justify-between font-normal", !selected && !(value && showUnknownValue) && !(allLabel && value === "") && "text-muted-foreground", className)}
        >
          <span className="truncate">{display}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-56 p-0" align="start" aria-label={aria["aria-label"] ?? searchPlaceholder}>
        {/* Filtering is done by filterOptions (ranked, capped), not by the command list itself. */}
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={searchPlaceholder} aria-label={searchPlaceholder} />
          <CommandList className="max-h-64">
            {loading ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground" role="status">
                Loading...
              </p>
            ) : (
              <>
                {shown.length === 0 && !customChoice && !(allLabel && query === "") && <CommandEmpty>{emptyText}</CommandEmpty>}
                <CommandGroup>
                  {allLabel && query === "" && (
                    <CommandItem value="__all__" onSelect={() => choose("")}>
                      <Check className={cn("mr-2 h-4 w-4", value === "" ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                      {allLabel}
                    </CommandItem>
                  )}
                  {shown.map((option) => (
                    <CommandItem key={option.value} value={option.value} className="group/option" onSelect={() => choose(option.value)}>
                      <Check className={cn("mr-2 h-4 w-4 shrink-0", value === option.value ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                      <span className="truncate">{option.label}</span>
                      {option.hint && <span className="ml-auto max-w-[60%] shrink-0 truncate pl-3 text-xs text-muted-foreground group-data-[selected=true]/option:text-accent-foreground">{option.hint}</span>}
                    </CommandItem>
                  ))}
                  {customChoice && (
                    <CommandItem value="__custom__" onSelect={() => choose(customChoice)}>
                      <Check className="mr-2 h-4 w-4 opacity-0" aria-hidden="true" />
                      <span className="truncate">Use &ldquo;{customChoice}&rdquo;</span>
                    </CommandItem>
                  )}
                </CommandGroup>
                {hidden > 0 && (
                  <p className="border-t border-border px-3 py-2 text-center text-xs text-muted-foreground">
                    {hidden.toLocaleString("en-IN")} more. Keep typing to narrow the list.
                  </p>
                )}
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
