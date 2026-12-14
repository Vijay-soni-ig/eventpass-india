import { Plus, Save, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { LocationPicker } from "@/components/ui/location-picker";
import { VenuePinField } from "@/components/venue/VenuePinField";

export interface VenueFormValues {
  name: string; code: string; description: string; address: string; city: string; state: string; country: string;
  postalCode: string; latitude: string; longitude: string; organizerId: string;
}
export const emptyVenueForm = (organizerId = ""): VenueFormValues => ({ name: "", code: "", description: "", address: "", city: "", state: "", country: "India", postalCode: "", latitude: "", longitude: "", organizerId });

const CITY_TEXT = /^[\p{L}\p{M}0-9][\p{L}\p{M}0-9 .,'’()&/-]*$/u;
const POSTAL = /^[A-Za-z0-9][A-Za-z0-9 .-]{2,14}$/;

/** Same rules as the server (server/src/routes/venues.ts), so a bad value is caught before the request. */
export function validateVenueForm(form: VenueFormValues): Record<string, string> {
  const next: Record<string, string> = {};
  const name = form.name.trim(), address = form.address.trim(), city = form.city.trim(), postal = form.postalCode.trim();
  if (!name) next.name = "Venue name is required";
  else if (name.length < 2) next.name = "Venue name must be at least 2 characters";
  if (!address) next.address = "Address is required";
  else if (address.length < 5) next.address = "Enter a more complete address";
  if (!city) next.city = "City is required";
  else if (!CITY_TEXT.test(city)) next.city = "Use letters, numbers, spaces and common punctuation only";
  if (!form.state.trim()) next.state = "State / province is required";
  if (!form.country.trim()) next.country = "Country is required";
  if (postal && !POSTAL.test(postal)) next.postalCode = "Enter a valid postal / ZIP code";
  const lat = form.latitude.trim(), lng = form.longitude.trim();
  if (lat || lng) {
    const la = Number(lat), ln = Number(lng);
    if (!lat || !lng) next.pin = "Enter both latitude and longitude, or leave both empty";
    else if (!Number.isFinite(la) || la < -90 || la > 90) next.pin = "Latitude must be a number between -90 and 90";
    else if (!Number.isFinite(ln) || ln < -180 || ln > 180) next.pin = "Longitude must be a number between -180 and 180";
  }
  return next;
}

/** The request body. On edit an emptied optional field is sent as null so the server clears it instead of keeping the old value. */
/** `chooseOrganizer` is true only when the user manages several organizations; otherwise the server uses their only one. */
export function venuePayload(form: VenueFormValues, editing: boolean, chooseOrganizer = true) {
  const optional = (value: string) => value.trim() || (editing ? null : undefined);
  const hasPin = form.latitude.trim() !== "";
  return {
    name: form.name.trim(),
    code: optional(form.code),
    description: optional(form.description),
    address: form.address.trim(),
    city: form.city.trim(),
    state: form.state.trim(),
    country: form.country.trim(),
    postalCode: optional(form.postalCode),
    ...(hasPin ? { latitude: Number(form.latitude), longitude: Number(form.longitude) } : editing ? { latitude: null, longitude: null } : {}),
    ...(!editing && chooseOrganizer && form.organizerId ? { organizerId: form.organizerId } : {}),
  };
}

interface Props {
  idPrefix: string;
  mode: "create" | "edit";
  value: VenueFormValues;
  onChange: (value: VenueFormValues) => void;
  errors: Record<string, string>;
  onSubmit: () => void;
  onCancel: () => void;
  busy?: boolean;
  organizers?: Array<{ organizerId: string; name: string }>;
}

export function VenueForm({ idPrefix, mode, value, onChange, errors, onSubmit, onCancel, busy, organizers = [] }: Props) {
  const set = (patch: Partial<VenueFormValues>) => onChange({ ...value, ...patch });
  const err = (key: string) => (errors[key] ? <p className="text-xs text-destructive">{errors[key]}</p> : null);
  return (
    <div className="rounded-lg border bg-muted/20 p-4">
      <div className="grid gap-4 md:grid-cols-2">
        {organizers.length > 1 && mode === "create" && (
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor={`${idPrefix}-organizer`}>Organization *</Label>
            <Select value={value.organizerId} onValueChange={(organizerId) => set({ organizerId })}>
              <SelectTrigger id={`${idPrefix}-organizer`}><SelectValue placeholder="Choose the organization this venue belongs to" /></SelectTrigger>
              <SelectContent>{organizers.map((o) => <SelectItem key={o.organizerId} value={o.organizerId}>{o.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-name`}>Venue name *</Label>
          <Input id={`${idPrefix}-name`} value={value.name} maxLength={160} onChange={(e) => set({ name: e.target.value })} aria-invalid={!!errors.name} placeholder="e.g. Gujarat Convention Centre" />
          {err("name")}
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-code`}>Venue code</Label>
          <Input id={`${idPrefix}-code`} value={value.code} maxLength={80} onChange={(e) => set({ code: e.target.value })} placeholder="Optional short code, e.g. GCC" />
        </div>
        <div className="space-y-2 md:col-span-2">
          <Label htmlFor={`${idPrefix}-description`}>Description</Label>
          <Textarea id={`${idPrefix}-description`} rows={2} value={value.description} maxLength={5000} onChange={(e) => set({ description: e.target.value })} placeholder="Optional notes about the venue" />
        </div>
        <div className="space-y-2 md:col-span-2">
          <Label htmlFor={`${idPrefix}-address`}>Address *</Label>
          <Input id={`${idPrefix}-address`} value={value.address} maxLength={500} onChange={(e) => set({ address: e.target.value })} aria-invalid={!!errors.address} placeholder="Street, building, landmark" />
          {err("address")}
        </div>
        <LocationPicker
          className="md:col-span-2"
          idPrefix={idPrefix}
          required={{ country: true, state: true, city: true }}
          errors={{ country: errors.country, state: errors.state, city: errors.city }}
          value={{ country: value.country, state: value.state, city: value.city }}
          onChange={(next) => onChange({ ...value, ...next })}
        />
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-postal`}>Postal / ZIP code</Label>
          <Input id={`${idPrefix}-postal`} value={value.postalCode} maxLength={30} onChange={(e) => set({ postalCode: e.target.value })} aria-invalid={!!errors.postalCode} placeholder="e.g. 380001" />
          {err("postalCode")}
        </div>
        <VenuePinField idPrefix={idPrefix} latitude={value.latitude} longitude={value.longitude} error={errors.pin} onChange={(latitude, longitude) => set({ latitude, longitude })} />
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onCancel}><X className="mr-2 h-4 w-4" />Cancel</Button>
        <Button disabled={busy} onClick={onSubmit}>{mode === "create" ? <><Plus className="mr-2 h-4 w-4" />Add venue</> : <><Save className="mr-2 h-4 w-4" />Save changes</>}</Button>
      </div>
    </div>
  );
}
