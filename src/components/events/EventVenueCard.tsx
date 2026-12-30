import { lazy, Suspense } from "react";
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadBoundary } from "@/components/LoadBoundary";
import type { gettingThereRows } from "@/lib/gettingThere";

const VenueLocationMap = lazy(() => import("@/components/venue/VenueLocationMap").then((m) => ({ default: m.VenueLocationMap })));

/** Where it is and how to get there: the map when the venue is pinned, the address, transport, parking and entrances. */
export function EventVenueCard({ pin, name, address, rows, mapUrl }: {
  pin: { latitude: number; longitude: number } | null;
  name: string;
  address: string;
  rows: ReturnType<typeof gettingThereRows>;
  mapUrl: string | null;
}) {
  return (
    <Card id="venue" className="scroll-mt-44 short:scroll-mt-4">
      <CardHeader><CardTitle as="h2">Venue</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {/* isolate: the map's own layers stay below the page's bars and the booking card. */}
        {pin && <div className="isolate"><LoadBoundary fallback={null}><Suspense fallback={<Skeleton className="h-44 w-full rounded-xl" />}>
          <VenueLocationMap latitude={pin.latitude} longitude={pin.longitude} label={name} className="h-44" />
        </Suspense></LoadBoundary></div>}
        {address && <p className="break-words text-sm">{address}</p>}
        {rows.length > 0 && <dl className="space-y-3 text-sm" data-testid="getting-there">
          {rows.map((row) => <div key={row.key} className="min-w-0">
            <dt className="font-medium">{row.label}</dt>
            {row.lines.map((line, index) => <dd key={index} className="whitespace-pre-line break-words text-muted-foreground">{line.text}{line.note && <span className="block">{line.note}</span>}</dd>)}
          </div>)}
        </dl>}
        {mapUrl && <Button variant="outline" asChild className="gap-2"><a href={mapUrl} target="_blank" rel="noreferrer"><MapPin className="h-4 w-4" aria-hidden="true" />Get directions<span className="sr-only"> (opens in a new tab)</span></a></Button>}
      </CardContent>
    </Card>
  );
}
