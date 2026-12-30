import { describe, expect, it } from "vitest";
import type { OrganizerSubscriptionEntry } from "@/hooks/organizer/useSubscription";
import { mostUrgent, usageRows } from "@/lib/planUsage";

type Numbers = Partial<Record<"exhibition" | "exhibitor" | "visitor" | "stall" | "team_member", [number, number | null]>>;
const entry = (numbers: Numbers, fullestEvent: OrganizerSubscriptionEntry["fullestEvent"] = null) => ({
  organizer: { id: "o", name: "O" }, subscription: null, trialConsumed: false, fullestEvent, attendeePerEventLimit: 1000,
  usage: Object.entries({ exhibition: [0, 1], exhibitor: [0, 50], visitor: [0, 1000], stall: [0, 50], team_member: [1, 3], ...numbers }).map(([resource, [currentUsage, limit]]) => ({ resource, currentUsage, limit })),
}) as unknown as OrganizerSubscriptionEntry;
const labels = (e: OrganizerSubscriptionEntry) => usageRows(e).map((r) => r.label);

describe("plan usage", () => {
  it("does not warn about the one event of a per-event plan", () => {
    const rows = usageRows(entry({ exhibition: [1, 1] }));
    expect(mostUrgent(rows)).toBeNull();
    expect(mostUrgent(usageRows(entry({ exhibition: [11, 12] })))?.resource).toBe("exhibition");
  });

  it("warns from 80% and acts on the fullest first", () => {
    expect(mostUrgent(usageRows(entry({ stall: [39, 50] })))).toBeNull();
    expect(mostUrgent(usageRows(entry({ stall: [40, 50], team_member: [3, 3] })))?.resource).toBe("team_member");
  });

  it("counts attendees at the fullest event, and the total only when that is what runs out", () => {
    const fullest = { id: "e", title: "Expo", attendees: 900, limit: 1000 };
    expect(mostUrgent(usageRows(entry({}, fullest)))).toMatchObject({ resource: "visitor", event: { id: "e" }, used: 900 });
    expect(labels(entry({ visitor: [900, 1000] }, { ...fullest, attendees: 10 }))).toContain("Attendees at all events");
    expect(labels(entry({ visitor: [900, 1000] }, fullest))).not.toContain("Attendees at all events");
  });

  it("hides stalls on plans without them, and unlimited is never running out", () => {
    expect(labels(entry({ stall: [0, 0] }))).not.toContain("Stalls");
    expect(mostUrgent(usageRows(entry({ exhibition: [900, null], stall: [900, null] })))).toBeNull();
  });
});
