import { useState } from "react";
import { Link } from "react-router-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getPublicEventPath } from "@/lib/publicUrls";

interface Person { id: string; participantType: string; name: string; title?: string | null; organization?: string | null; photoUrl?: string | null }

/** Groups in page order. Speakers are people; sponsors and partners are shown by their logo. */
const GROUPS = [
  { type: "SPEAKER", label: "Speakers", logos: false },
  { type: "CUSTOM", label: "Participants", logos: false },
  { type: "STAFF", label: "Team", logos: false },
  { type: "SPONSOR", label: "Sponsors", logos: true },
  { type: "PARTNER", label: "Partners", logos: true },
  { type: "VENDOR", label: "Vendors", logos: true },
];
const FIRST = 8;

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("");

function Group({ eventId, label, logos, people }: { eventId: string; label: string; logos: boolean; people: Person[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? people : people.slice(0, FIRST);
  const path = (person: Person) => `${getPublicEventPath(eventId)}/participants/${person.id}`;
  return (
    <Card>
      <CardHeader><CardTitle as="h2">{label}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {logos ? (
          <ul className="flex flex-wrap gap-3">
            {shown.map((person) => (
              <li key={person.id} className="min-w-0">
                <Link to={path(person)} className="flex min-h-14 max-w-full items-center gap-3 rounded-lg border px-4 py-2 transition-colors hover:bg-muted/50">
                  {person.photoUrl && <img src={person.photoUrl} alt="" className="h-9 max-w-24 shrink-0 object-contain" loading="lazy" />}
                  <span className="min-w-0">
                    <span className="block break-words text-sm font-medium">{person.name}</span>
                    {person.title && <span className="block break-words text-xs text-muted-foreground">{person.title}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {shown.map((person) => (
              <li key={person.id} className="min-w-0">
                <Link to={path(person)} className="-mx-2 flex min-h-14 items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/50">
                  <Avatar className="h-11 w-11 shrink-0">
                    <AvatarImage src={person.photoUrl ?? undefined} alt="" className="object-cover" />
                    <AvatarFallback className="text-sm font-semibold">{initials(person.name)}</AvatarFallback>
                  </Avatar>
                  <span className="min-w-0">
                    <span className="block break-words font-medium">{person.name}</span>
                    {(person.title || person.organization) && <span className="block break-words text-sm text-muted-foreground">{[person.title, person.organization].filter(Boolean).join(" · ")}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {people.length > FIRST && <Button type="button" variant="outline" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `See all ${people.length} ${label.toLowerCase()}`}</Button>}
      </CardContent>
    </Card>
  );
}

/** Who takes part besides the exhibitors, a card for each kind. Each person opens their own page. */
export function EventPeople({ eventId, people }: { eventId: string; people: Person[] }) {
  const known = new Set(GROUPS.map((group) => group.type));
  return GROUPS.map((group) => {
    const members = people.filter((person) => person.participantType === group.type || (group.type === "CUSTOM" && !known.has(person.participantType)));
    return members.length > 0 ? <Group key={group.type} eventId={eventId} label={group.label} logos={group.logos} people={members} /> : null;
  });
}
