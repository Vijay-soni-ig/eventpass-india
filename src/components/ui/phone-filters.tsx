import { useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Keeps a list's filters behind one button on a phone, so the list itself is on the first screen.
 * From `sm` up the filters sit in the toolbar as usual.
 */
export function PhoneFilters({ active, children }: { active?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant={active ? "secondary" : "outline"} className="sm:hidden" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <SlidersHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />{active ? "Filters (on)" : "Filters"}
      </Button>
      <div className={open ? "contents" : "hidden sm:contents"}>{children}</div>
    </>
  );
}
