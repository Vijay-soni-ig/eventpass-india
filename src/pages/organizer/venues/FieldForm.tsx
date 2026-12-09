import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { Field, Values } from "./venueFields";

interface Props {
  idPrefix: string;
  fields: Field[];
  values: Values;
  onChange: (values: Values) => void;
  editing?: boolean;
  disabled?: boolean;
  className?: string;
}

/** Renders a list of Field definitions as a labelled responsive grid; the caller owns the values and the submit button. */
export function FieldForm({ idPrefix, fields, values, onChange, editing = false, disabled, className }: Props) {
  const set = (key: string, value: string | boolean) => onChange({ ...values, [key]: value });
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2 lg:grid-cols-3", className)}>
      {fields.filter((f) => editing || !f.editOnly).map((f) => {
        const id = `${idPrefix}-${f.key}`;
        const value = values[f.key];
        if (f.kind === "checkbox") {
          return (
            <div key={f.key} className="flex items-center gap-2 pt-6">
              <Checkbox id={id} disabled={disabled} checked={Boolean(value)} onCheckedChange={(checked) => set(f.key, checked === true)} />
              <Label htmlFor={id} className="font-normal">{f.label}</Label>
            </div>
          );
        }
        return (
          <div key={f.key} className={cn("space-y-1.5", (f.full || f.kind === "textarea") && "sm:col-span-2 lg:col-span-3")}>
            <Label htmlFor={id}>{f.label}{f.required ? " *" : ""}</Label>
            {f.kind === "select" ? (
              <Select value={String(value ?? "")} onValueChange={(v) => set(f.key, v)} disabled={disabled}>
                <SelectTrigger id={id}><SelectValue /></SelectTrigger>
                <SelectContent>{f.options?.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
              </Select>
            ) : f.kind === "textarea" ? (
              <Textarea id={id} rows={2} disabled={disabled} value={String(value ?? "")} maxLength={5000} onChange={(e) => set(f.key, e.target.value)} />
            ) : (
              <Input
                id={id}
                type={f.kind === "datetime" ? "datetime-local" : f.kind === "number" ? "number" : "text"}
                inputMode={f.kind === "number" ? "numeric" : undefined}
                min={f.kind === "number" ? f.min : undefined}
                max={f.kind === "number" ? f.max : undefined}
                maxLength={f.kind === "text" ? 160 : undefined}
                placeholder={f.placeholder}
                disabled={disabled}
                value={String(value ?? "")}
                onChange={(e) => set(f.key, e.target.value)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
