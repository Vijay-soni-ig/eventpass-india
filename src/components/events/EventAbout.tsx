import { Award, Building2, Calendar, Handshake, Mic, ShieldCheck, Store, Ticket, Users, Zap } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ReadMore } from "@/components/ui/read-more";

// The icons an organizer can pick for a highlight (the server checks against the same keys).
const HIGHLIGHT_ICONS: Record<string, typeof Users> = {
  users: Users, store: Store, mic: Mic, handshake: Handshake, award: Award,
  zap: Zap, calendar: Calendar, ticket: Ticket, "shield-check": ShieldCheck, building2: Building2,
};

interface Highlight { id: string; title: string; description: string | null; iconKey: string | null }
interface Audience { id: string; name: string; description: string | null }

/** What the event is: its text, what to expect and who it is for, in one card. Renders nothing when none of it is filled in. */
export function EventAbout({ title, description, highlights, audiences }: {
  title: string;
  description?: string | null;
  highlights?: Highlight[];
  audiences?: Audience[];
}) {
  const text = description?.trim();
  const points = (highlights ?? []).filter((item) => item.title);
  const people = (audiences ?? []).filter((item) => item.name);
  if (!text && points.length === 0 && people.length === 0) return null;
  return (
    <Card id="overview" className="scroll-mt-44 short:scroll-mt-4">
      <CardHeader><CardTitle as="h2">About</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        {text && <ReadMore text={text} about={title} className="leading-7 text-muted-foreground" />}
        {points.length > 0 && (
          <ul aria-label="What to expect" className="grid grid-cols-2 gap-x-4 gap-y-4 sm:gap-x-6">
            {points.map((item) => {
              const Icon = item.iconKey ? HIGHLIGHT_ICONS[item.iconKey] : undefined;
              return (
                <li key={item.id} className="flex min-w-0 flex-col items-start gap-1.5 sm:flex-row sm:gap-3">
                  {Icon && <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />}
                  <div className="min-w-0">
                    <p className="break-words font-medium">{item.title}</p>
                    {item.description && <p className="break-words text-sm text-muted-foreground">{item.description}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {people.length > 0 && (
          <p className="break-words text-sm text-muted-foreground">
            <span className="font-medium text-foreground">Good for: </span>
            {people.map((item) => (item.description ? `${item.name} (${item.description})` : item.name)).join(", ")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
