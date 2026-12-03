import { lazy, Suspense, useState } from "react";
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

const VenueLocationMap = lazy(() => import("@/components/venue/VenueLocationMap").then((m) => ({ default: m.VenueLocationMap })));

const INDIA_CENTER = { latitude: 20.5937, longitude: 78.9629 };

interface VenuePinFieldProps {
  latitude: string;
  longitude: string;
  onChange: (latitude: string, longitude: string) => void;
  error?: string;
  disabled?: boolean;
  idPrefix: string;
}

/** Latitude/longitude inputs plus an optional OpenStreetMap picker. Values are strings so a half-typed number is
 *  not rewritten under the cursor; the parent validates and converts them on save. */
export function VenuePinField({ latitude, longitude, onChange, error, disabled, idPrefix }: VenuePinFieldProps) {
  const [open, setOpen] = useState(false);
  const lat = Number(latitude);
  const lng = Number(longitude);
  const hasPin = latitude.trim() !== "" && longitude.trim() !== "" && Number.isFinite(lat) && Number.isFinite(lng);
  const round = (n: number) => String(Math.round(n * 1e6) / 1e6);

  return (
    <div className="space-y-3 md:col-span-2">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-lat`}>Latitude</Label>
          <Input id={`${idPrefix}-lat`} inputMode="decimal" disabled={disabled} value={latitude} onChange={(e) => onChange(e.target.value, longitude)} placeholder="e.g. 23.0225" aria-invalid={!!error} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-lng`}>Longitude</Label>
          <Input id={`${idPrefix}-lng`} inputMode="decimal" disabled={disabled} value={longitude} onChange={(e) => onChange(latitude, e.target.value)} placeholder="e.g. 72.5714" aria-invalid={!!error} />
        </div>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground">Optional. A pin lets visitors see the venue on a map and get directions. In Google Maps or OpenStreetMap, right-click the venue to copy its coordinates.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          <MapPin className="mr-2 h-4 w-4" aria-hidden="true" />{open ? "Hide map" : hasPin ? "Adjust pin on map" : "Place pin on map"}
        </Button>
        {(latitude || longitude) && <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onChange("", "")}>Remove pin</Button>}
      </div>
      {open && (
        <Suspense fallback={<Skeleton className="h-72 w-full rounded-xl" />}>
          <VenueLocationMap
            className="h-72"
            label="venue pin"
            latitude={hasPin ? lat : INDIA_CENTER.latitude}
            longitude={hasPin ? lng : INDIA_CENTER.longitude}
            zoom={hasPin ? 15 : 5}
            onPick={(la, ln) => onChange(round(la), round(ln))}
          />
          <p className="text-xs text-muted-foreground">Click the map or drag the pin to the venue entrance.</p>
        </Suspense>
      )}
    </div>
  );
}
