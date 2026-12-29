import { Gift } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { UniversalEventDetail } from "@/types/event";

/** On the public event page: stamps to collect at the stalls, and what they open. Renders nothing without offers. */
export function EventExpoPass({ expoPass }: { expoPass: UniversalEventDetail["expoPass"] }) {
  if (!expoPass || expoPass.offers.length === 0) return null;
  return (
    <Card data-testid="event-expo-pass">
      <CardHeader>
        <CardTitle as="h2">Expo Pass</CardTitle>
        <CardDescription>Free with your ticket. Visit {expoPass.stampsNeeded} stalls, get a stamp at each, and unlock these offers.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3 sm:grid-cols-2">
          {expoPass.offers.map((offer) => (
            <li key={offer.id} className="flex min-w-0 items-start gap-3">
              <Gift className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0"><span className="block break-words font-medium">{offer.title}</span>{offer.companyName && <span className="block break-words text-sm text-muted-foreground">{offer.companyName}</span>}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
