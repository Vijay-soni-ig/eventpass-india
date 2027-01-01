import { cn } from "@/lib/utils";

/** The row that holds one-tap filter chips, shared by every search page. */
export const QUICK_FILTER_ROW = "-mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0";

/** A one-tap filter chip, pressed or not. */
export const quickFilterChip = (pressed: boolean) =>
  cn(
    "min-h-10 shrink-0 rounded-full border px-4 text-sm font-medium transition-colors duration-fast ease-standard focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
    pressed ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-muted",
  );
