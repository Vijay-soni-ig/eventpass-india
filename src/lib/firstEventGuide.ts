/**
 * The steps a new organizer takes to get their first event in front of visitors, worked out
 * from what already exists. The dashboard shows them until something is published.
 */
export interface GuideStep {
  key: "profile" | "venue" | "create" | "payments" | "publish";
  title: string;
  description: string;
  done: boolean;
  optional?: boolean;
  /** Where the step's action goes, and what the action says. */
  to: string;
  action: string;
}

interface GuideInput {
  /** The most recent event of any status, if there is one. */
  firstEvent: { id: string; title: string; exhibition?: { id: string } | null } | null;
  hasPublished: boolean;
  hasVenue: boolean;
  /** Whether a way to be paid is set up (connected Razorpay or direct UPI). Undefined hides the step: unknown, or the person can't manage payments. */
  hasPaymentRoute?: boolean;
}

/** Where an organizer works on an event: exhibitions have their own workspace. */
export function eventWorkspacePath(event: { id: string; exhibition?: { id: string } | null }): string {
  return event.exhibition ? `/organizer/exhibitions/${event.exhibition.id}/overview` : `/organizer/events/${event.id}`;
}

export function getFirstEventGuide({ firstEvent, hasPublished, hasVenue, hasPaymentRoute }: GuideInput): GuideStep[] {
  const steps: GuideStep[] = [
    {
      key: "profile",
      title: "Set up your organization",
      description: "Done during sign-up. Visitors see it on your public page.",
      done: true,
      to: "/organizer/profile",
      action: "Review",
    },
    {
      key: "venue",
      title: "Save your venue",
      description: "Saved venues fill in the address, map and halls for every event you hold there.",
      done: hasVenue,
      optional: true,
      to: "/organizer/venues",
      action: hasVenue ? "View venues" : "Add venue",
    },
    {
      key: "create",
      title: "Create your first event",
      description: firstEvent
        ? `"${firstEvent.title}" is saved as a draft.`
        : "Only a title is needed to save a draft. Add the rest whenever you're ready.",
      done: Boolean(firstEvent),
      to: firstEvent ? eventWorkspacePath(firstEvent) : "/organizer/events/new",
      action: firstEvent ? "Open" : "Create event",
    },
    ...(hasPaymentRoute === undefined
      ? []
      : [{
          key: "payments" as const,
          title: "Get ready to be paid",
          description: "Needed only for paid tickets and stalls. Connect Razorpay or turn on direct UPI so buyers can check out.",
          done: hasPaymentRoute,
          optional: true,
          to: "/organizer/settings?tab=payments",
          action: hasPaymentRoute ? "Review" : "Set up payments",
        }]),
    {
      key: "publish",
      title: "Publish it",
      description: "The event page lists what is still missing and takes you straight to each field.",
      done: hasPublished,
      to: firstEvent ? eventWorkspacePath(firstEvent) : "/organizer/events/new",
      action: "See what's left",
    },
  ];
  return steps;
}
