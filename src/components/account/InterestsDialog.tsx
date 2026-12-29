import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSaveVisitorPreferences, useVisitorPreferences } from "@/hooks/usePersonalization";
import { usePublicEventCategories } from "@/hooks/usePublicEvents";
import { usePublicExhibitions } from "@/hooks/usePublicExhibitions";
import { addLookingFor } from "@/lib/lookingFor";
import { quickFilterChip } from "@/lib/quickFilterChip";

const MAX_CHOICES = 10;
/** Industries shown before "Show all": there are about forty. */
const FIRST_INDUSTRIES = 8;

/** What a visitor looks for, their industries and cities, in one short form. Used on My interests, home and inside an expo. */
export function InterestsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const saved = useVisitorPreferences(open);
  const categories = usePublicEventCategories();
  const { data: exhibitions = [] } = usePublicExhibitions();
  const save = useSaveVisitorPreferences();
  const [lookingFor, setLookingFor] = useState<string[]>([]);
  const [industries, setIndustries] = useState<string[]>([]);
  const [cities, setCities] = useState<string[]>([]);
  const [allIndustries, setAllIndustries] = useState(false);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !saved.data) return;
    setLookingFor(saved.data.lookingFor ?? []);
    setIndustries(saved.data.preferredCategoryIds);
    setCities(saved.data.preferredCities);
    setTyped("");
    setAllIndustries(false);
    setProblem(null);
  }, [open, saved.data]);

  // Cities with an event now, plus the ones already chosen (they may have none this month).
  const cityOptions = [...new Set([...cities, ...exhibitions.map((event) => event.city?.trim()).filter((city): city is string => !!city)])].sort((a, b) => a.localeCompare(b)).slice(0, 24);
  const industryOptions = categories.data?.categories ?? [];
  // Folded: the first few, plus any already chosen, so a choice is never hidden.
  const shownIndustries = allIndustries ? industryOptions : industryOptions.filter((item, i) => i < FIRST_INDUSTRIES || industries.includes(item.id));
  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((item) => item !== value) : list.length < MAX_CHOICES ? [...list, value] : list);

  const add = (): string[] | null => {
    const next = addLookingFor(lookingFor, typed);
    setProblem(next.error ?? null);
    if (next.error) return null;
    setLookingFor(next.list);
    setTyped("");
    return next.list;
  };

  const submit = () => {
    // Words typed but not added yet are meant to be saved too.
    const list = add();
    if (!list) return;
    // An industry switched off by us since it was chosen would be refused: leave it out.
    const known = categories.data ? industries.filter((id) => industryOptions.some((item) => item.id === id)) : industries;
    save.mutate({ lookingFor: list, preferredCategoryIds: known, preferredCities: cities }, {
      onSuccess: () => { toast.success("Saved. We'll use it to pick events and stalls for you."); onOpenChange(false); },
      onError: (error) => setProblem(error instanceof Error && error.message ? error.message : "Couldn't save. Please try again."),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>What do you look for?</DialogTitle>
          <DialogDescription>We use it to pick events for you, and the stalls to visit first. Only you see it.</DialogDescription>
        </DialogHeader>
        <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <div className="space-y-2">
            <Label htmlFor="looking-for">Products or services</Label>
            <div className="flex gap-2">
              <Input
                id="looking-for"
                value={typed}
                maxLength={200}
                placeholder="Such as packing machines"
                aria-describedby={problem ? "looking-for-problem" : undefined}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && typed.trim()) { e.preventDefault(); add(); } }}
              />
              <Button type="button" variant="outline" onClick={add} disabled={!typed.trim()}>Add</Button>
            </div>
            {lookingFor.length > 0 && (
              <ul className="flex flex-wrap gap-2" aria-label="Added">
                {lookingFor.map((item) => (
                  <li key={item} className="inline-flex max-w-full items-center rounded-full bg-secondary pl-3 text-sm text-secondary-foreground">
                    <span className="truncate">{item}</span>
                    <button type="button" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" aria-label={`Remove ${item}`} onClick={() => setLookingFor(lookingFor.filter((other) => other !== item))}>
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {industryOptions.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Industries</legend>
              <div className="flex flex-wrap gap-2">
                {shownIndustries.map((item) => (
                  <button key={item.id} type="button" aria-pressed={industries.includes(item.id)} className={quickFilterChip(industries.includes(item.id))} onClick={() => setIndustries(toggle(industries, item.id))}>{item.name}</button>
                ))}
                {shownIndustries.length < industryOptions.length && <Button type="button" variant="ghost" className="text-primary hover:text-primary" onClick={() => setAllIndustries(true)}>Show all industries</Button>}
              </div>
            </fieldset>
          )}
          {cityOptions.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Cities</legend>
              <div className="flex flex-wrap gap-2">
                {cityOptions.map((city) => (
                  <button key={city} type="button" aria-pressed={cities.includes(city)} className={quickFilterChip(cities.includes(city))} onClick={() => setCities(toggle(cities, city))}>{city}</button>
                ))}
              </div>
            </fieldset>
          )}
          {problem && <p id="looking-for-problem" role="alert" className="text-sm text-destructive">{problem}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={save.isPending || saved.isLoading}>{save.isPending ? "Saving..." : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
