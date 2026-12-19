import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Asked for inside an apply flow when the business has no name yet: it is saved, then the application goes in. */
export function BusinessNameField({ id, value, onChange, error }: { id: string; value: string; onChange: (value: string) => void; error: string | null }) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Business name</Label>
      <Input
        id={id}
        value={value}
        maxLength={160}
        autoComplete="organization"
        aria-invalid={!!error}
        aria-describedby={error ? `${hintId} ${errorId}` : hintId}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={hintId} className="text-xs text-muted-foreground">Organizers see this name on your application. You can change it later in your business profile.</p>
      {error && <p id={errorId} role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
