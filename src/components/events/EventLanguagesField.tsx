import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useOrganizerEventLanguages } from "@/hooks/platform/usePlatformAdmin";

interface EventLanguagesFieldProps {
  /** Ids of the chosen languages. */
  value: string[];
  onChange: (value: string[]) => void;
  /** The languages the event already has. One an admin has since archived stays listed, so it can be kept or removed. */
  existing?: { id: string; name: string }[];
}

/** "Languages" on the Create and Edit event forms: any number of the platform's active languages. Shows nothing until some exist. */
export function EventLanguagesField({ value, onChange, existing = [] }: EventLanguagesFieldProps) {
  const { data: active = [] } = useOrganizerEventLanguages();
  const options = [...active, ...existing.filter((language) => !active.some((a) => a.id === language.id))];
  if (options.length === 0) return null;

  const toggle = (id: string, checked: boolean) => onChange(checked ? [...value, id] : value.filter((v) => v !== id));

  return (
    <div className="space-y-2 md:col-span-2" role="group" aria-labelledby="event-languages-label">
      <Label id="event-languages-label">Languages</Label>
      <div className="flex flex-wrap gap-x-5 gap-y-3">
        {options.map((language) => (
          <div key={language.id} className="flex items-center gap-2">
            <Checkbox id={`event-language-${language.id}`} aria-label={language.name} checked={value.includes(language.id)} onCheckedChange={(checked) => toggle(language.id, checked === true)} />
            <Label htmlFor={`event-language-${language.id}`} className="font-normal">{language.name}</Label>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Optional. Pick every language the event is held in.</p>
    </div>
  );
}
