import { useState } from "react";
import { Link } from "react-router-dom";
import { MapPin, Sparkles } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InterestsDialog } from "@/components/account/InterestsDialog";
import { useAuth } from "@/hooks/useAuth";
import { useSuggestedStalls } from "@/hooks/useEventInterest";

/**
 * "Stalls for you" inside an expo: confirmed exhibitors that show what this visitor looks for, each with the product
 * that matched. Someone who has not said yet gets one line asking. Nothing for signed-out visitors or when it fails:
 * the full list of exhibitors is right below.
 */
export function StallsForYou({ eventId, onFindStall }: { eventId: string; onFindStall?: (stallId: string) => void }) {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const { data } = useSuggestedStalls(eventId, !!user);
  if (!user || !data?.exhibitors) return null;
  const asked = data.lookingFor.length > 0;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle as="h2" className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-primary" aria-hidden="true" /> Stalls for you</CardTitle>
        {asked && <Button type="button" variant="ghost" className="-ml-4 text-primary hover:text-primary sm:ml-0" onClick={() => setEditing(true)}>Change what I look for</Button>}
      </CardHeader>
      <CardContent>
        {data.stalls.length > 0 ? (
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.stalls.map((row) => {
              const name = row.companyName ?? "Unnamed exhibitor";
              const place = row.stall?.code ? `Stall ${row.stall.code}` : row.boothNumber ? `Booth ${row.boothNumber}` : null;
              const stallId = row.stall?.id;
              return (
                <li key={row.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-4">
                  <Avatar className="h-12 w-12 shrink-0 rounded-xl border border-border">
                    <AvatarImage src={row.logoUrl ?? undefined} alt="" className="object-contain" />
                    <AvatarFallback className="rounded-xl font-display font-semibold">{name.charAt(0)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-semibold">{row.pageId ? <Link to={`/exhibitor-directory/${row.pageId}`} className="hover:text-primary hover:underline">{name}</Link> : name}</p>
                    <p className="break-words text-sm text-muted-foreground">Shows {row.matched}</p>
                    {place && (stallId && onFindStall ? (
                      <Button type="button" variant="ghost" className="-ml-2 gap-1.5 px-2 text-primary hover:text-primary" aria-label={`Find ${name} on the map, ${place}`} onClick={() => onFindStall(stallId)}>
                        <MapPin className="h-4 w-4" aria-hidden="true" /> {place}
                      </Button>
                    ) : <p className="text-sm">{place}</p>)}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : asked ? (
          <p className="text-sm text-muted-foreground">No exhibitor here shows {data.lookingFor.join(", ")} yet. All exhibitors are listed below.</p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">Tell us what you look for, and see which stalls to visit first.</p>
            <Button type="button" variant="outline" onClick={() => setEditing(true)}>Say what I look for</Button>
          </div>
        )}
      </CardContent>
      <InterestsDialog open={editing} onOpenChange={setEditing} />
    </Card>
  );
}
