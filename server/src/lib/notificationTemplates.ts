import type { NotificationChannel } from "./notificationOutboxService";

export interface NotificationTemplateContext {
  eventType: string;
  payload: Record<string, unknown>;
  entityId: string;
}

export interface NotificationTemplate {
  key: string;
  version: number;
  channels: NotificationChannel[];
  render: (context: NotificationTemplateContext) => {
    title: string;
    body: string;
    actionUrl: string;
  };
}

function stringValue(payload: Record<string, unknown>, key: string, fallback: string): string {
  const value = payload[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

/**
 * Defense-in-depth for notification action URLs. Every current call site
 * (notificationService.ts, notificationEventRegistry.ts's stall-expiry
 * template) already only ever builds these from validated/internal values
 * (a UUID entity id, or a slug already constrained to
 * `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` — see organizerProfile.ts's slugSchema), so
 * no known path can currently deliver an unsafe URL. This still guards the
 * shared template layer itself so a future or mistaken caller can never
 * smuggle an open-redirect ("//evil.example.com", "https://evil.example.com")
 * or a script-executing scheme ("javascript:", "data:", "vbscript:") into a
 * rendered notification's action link: only an internal, root-relative path
 * is accepted, otherwise the caller's fallback is used instead.
 */
/** True if `value` contains any ASCII control character (code points 0x00-0x1f). Written as a
 * charCode scan rather than a `[\x00-\x1f]` regex class so the check doesn't trip the
 * `no-control-regex` lint rule while still rejecting the same inputs. */
function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) <= 0x1f) {
      return true;
    }
  }
  return false;
}

function safeActionUrl(candidate: string, fallback: string): string {
  if (
    candidate.startsWith("/") &&
    !candidate.startsWith("//") &&
    !/^\/\\/i.test(candidate) &&
    !hasControlCharacter(candidate)
  ) {
    return candidate;
  }
  return fallback;
}

function renderFollowerTemplate(payload: Record<string, unknown>, fallbackTitle: string, fallbackBody: string, fallbackActionUrl = "/notifications") {
  return {
    title: stringValue(payload, "title", fallbackTitle),
    body: stringValue(payload, "message", fallbackBody),
    actionUrl: safeActionUrl(stringValue(payload, "actionUrl", fallbackActionUrl), fallbackActionUrl),
  };
}

// Event cancellation notices (lib/eventCancellation.ts). The event title and
// the organizer's reason come from our own database, never from the recipient.
function cancellationReasonSentence(payload: Record<string, unknown>): string {
  const reason = stringValue(payload, "reason", "");
  return reason ? ` The organizer's note: "${reason.slice(0, 300)}"` : "";
}

// Schedule-change notices (lib/eventScheduleChange.ts): the summary is built from our own stored values.
function scheduleChangeSummary(payload: Record<string, unknown>): string {
  const parts: string[] = [];
  const when = stringValue(payload, "newWhen", "");
  const where = stringValue(payload, "newWhere", "");
  if (when) parts.push(`New date: ${when.slice(0, 120)}.`);
  if (where) parts.push(`New venue: ${where.slice(0, 160)}.`);
  return parts.join(" ");
}

/** Central notification-template registry. Templates are versioned independently from delivery providers. */
export const NOTIFICATION_TEMPLATES: Record<string, NotificationTemplate> = {
  EVENT_PUBLISHED: {
    key: "event-published",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "New event published", "A new event from an organizer you follow is now available."),
  },
  EVENT_UPDATED: {
    key: "event-updated",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Event details updated", "An event from an organizer you follow has been updated."),
  },
  EVENT_DATE_CHANGED: {
    key: "event-date-changed",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Event date changed", "An event from an organizer you follow has a new schedule."),
  },
  EVENT_TICKETS_AVAILABLE: {
    key: "event-tickets-available",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Tickets available", "Tickets are now available for an event you follow."),
  },
  ORGANIZER_PROFILE_UPDATED: {
    key: "organizer-profile-updated",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Organizer profile updated", "An organizer you follow has updated their profile.", "/organizers"),
  },
  REGISTRATION_SUBMITTED: {
    key: "registration-submitted",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Registration received", "Your registration for this event has been received."),
  },
  REGISTRATION_CONFIRMED: {
    key: "registration-confirmed",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Registration confirmed", "Your registration for this event is confirmed."),
  },
  REGISTRATION_CANCELLED: {
    key: "registration-cancelled",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Registration cancelled", "Your registration for this event has been cancelled."),
  },

  WHATSAPP_CAMPAIGN: { key: "whatsapp-campaign", version: 1, channels: ["WHATSAPP"], render: ({ payload }) => renderFollowerTemplate(payload, "Event update", "You have a new event update.") },
  PARTICIPANT_CREATED: {
    key: "participant-created",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Participant added", "A participant has been added to your event."),
  },
  PARTICIPANT_UPDATED: {
    key: "participant-updated",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Participant updated", "A participant profile has been updated."),
  },
  PARTICIPANT_SESSION_ASSIGNED: {
    key: "participant-session-assigned",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Participant session assignment updated", "A participant has been assigned to a session."),
  },
  PARTICIPANT_SPONSOR_PACKAGE_ASSIGNED: {
    key: "participant-sponsor-package-assigned",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Sponsor package assignment updated", "A sponsor package assignment has been updated."),
  },
  PARTICIPANT_VENDOR_SERVICE_ASSIGNED: {
    key: "participant-vendor-service-assigned",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Vendor service assignment updated", "A vendor service assignment has been updated."),
  },
  EXHIBITOR_KYC_RESUBMISSION_REQUIRED: {
    key: "exhibitor-kyc-resubmission-required", version: 1, channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "KYC documents need attention", "A KYC document was rejected. Review the feedback and submit a replacement.", "/exhibitor-dashboard/documents"),
  },
  EXHIBITOR_KYC_VERIFIED: {
    key: "exhibitor-kyc-verified", version: 1, channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Exhibitor KYC verified", "Your submitted KYC documents have been approved.", "/exhibitor-dashboard/documents"),
  },
  EXHIBITOR_APPLICATION_SUBMITTED: {
    key: "exhibitor-application-submitted", version: 2, channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "New exhibitor application", "An exhibitor has applied to participate in your exhibition.", "/organizer/exhibitions"),
  },
  EXHIBITOR_APPLICATION_APPROVED: {
    key: "exhibitor-application-approved", version: 1, channels: ["IN_APP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Application approved", "Your exhibitor application has been approved. You can now reserve a stall.", "/exhibitor-dashboard/participations"),
  },
  EXHIBITOR_APPLICATION_REJECTED: {
    key: "exhibitor-application-rejected", version: 1, channels: ["IN_APP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Application not approved", "Your exhibitor application was not approved.", "/exhibitor-dashboard/participations"),
  },
  BOOTH_DESIGN_SUBMITTED: {
    key: "booth-design-submitted", version: 1, channels: ["IN_APP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Booth design to review", "An exhibitor sent a booth design for you to review.", "/organizer/exhibitions"),
  },
  BOOTH_DESIGN_APPROVED: {
    key: "booth-design-approved", version: 1, channels: ["IN_APP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Booth design approved", "Your booth design is approved. Visitors now see it in the 3D hall.", "/exhibitor-dashboard/participations"),
  },
  BOOTH_DESIGN_CHANGES_REQUESTED: {
    key: "booth-design-changes-requested", version: 1, channels: ["IN_APP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Booth design needs changes", "The organizer asked for changes to your booth design.", "/exhibitor-dashboard/participations"),
  },
  STALL_BOOKING_CONFIRMED: {
    key: "stall-booking-confirmed", version: 1, channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Stall booking confirmed", "Your payment was verified and your stall booking is confirmed.", "/exhibitor-dashboard/participations"),
  },
  STALL_PAYMENT_FAILED: {
    key: "stall-payment-failed", version: 1, channels: ["IN_APP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Stall payment unsuccessful", "Your payment could not be completed. Your stall reservation remains available for another payment attempt.", "/exhibitor-dashboard/participations"),
  },
  SUPPORT_TICKET_CREATED: {
    key: "support-ticket-created",
    version: 1,
    channels: ["IN_APP"],
    render: () => ({ title: "New support request", body: "A customer submitted a support request.", actionUrl: "/platform/support" }),
  },
  SUPPORT_CUSTOMER_REPLIED: {
    key: "support-customer-replied",
    version: 1,
    channels: ["IN_APP"],
    render: () => ({ title: "Customer replied", body: "A customer added a reply to a support ticket.", actionUrl: "/platform/support" }),
  },
  SUPPORT_STAFF_REPLIED: {
    key: "support-staff-replied",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => ({ title: "Support team replied", body: "The support team has replied to your ticket.", actionUrl: payload.ownerType === "exhibitor" ? "/exhibitor-dashboard/support" : payload.ownerType === "organizer" ? "/organizer/support" : "/support" }),
  },
  SUPPORT_STATUS_CHANGED: {
    key: "support-status-changed",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => ({ title: "Support ticket updated", body: "The status of your support ticket has changed.", actionUrl: payload.ownerType === "exhibitor" ? "/exhibitor-dashboard/support" : "/organizer/support" }),
  },
  SUPPORT_ASSIGNED: {
    key: "support-assigned",
    version: 1,
    channels: ["IN_APP"],
    render: () => ({ title: "Support ticket assigned", body: "A support ticket has been assigned to you.", actionUrl: "/platform/support" }),
  },
  SUPPORT_INTERNAL_NOTE_ADDED: {
    key: "support-internal-note-added",
    version: 1,
    channels: ["IN_APP"],
    render: () => ({ title: "Internal support note added", body: "A teammate added an internal note to a support ticket.", actionUrl: "/platform/support" }),
  },
  STALL_RESERVATION_EXPIRED: {
    key: "stall-reservation-expired",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const stallLabel = stringValue(payload, "stallLabel", "your reserved stall");
      return {
        title: "Stall reservation expired",
        body: `Your reservation for ${stallLabel} was released because payment wasn't completed within the reservation window. You can select a stall again from My Participations.`,
        actionUrl: "/exhibitor-dashboard/participations",
      };
    },
  },
  STALL_WAITLIST_OFFER: {
    key: "stall-waitlist-offer",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const stallLabel = stringValue(payload, "stallLabel", "a stall you waited for");
      return {
        title: "A stall you waited for is available",
        body: `${stallLabel} is free and we're holding it for you for 24 hours. Reserve it from My Participations before the hold ends.`,
        actionUrl: "/exhibitor-dashboard/stalls",
      };
    },
  },
  EVENT_CANCELLED_ATTENDEE: {
    key: "event-cancelled-attendee",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "An event you booked");
      return {
        title: `${title} has been cancelled`,
        body: `The organizer has cancelled ${title}. Your tickets are no longer valid. If you paid, we're refunding you in full to your original payment method. Banks usually take 5 to 7 working days to show it.${cancellationReasonSentence(payload)}`,
        actionUrl: "/my-tickets",
      };
    },
  },

  EVENT_TICKET_RECEIVED: {
    key: "event-ticket-received",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "A ticket was sent to you", "Someone sent you an event ticket. You'll find it in My tickets.", "/my-tickets"),
  },
  EVENT_TICKETS_CONFIRMED: {
    key: "event-tickets-confirmed",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Your tickets are confirmed", "Your tickets are confirmed. You'll find them in My tickets.", "/my-tickets"),
  },
  EVENT_REMINDER_DAY_BEFORE: {
    key: "event-reminder-day-before",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Your event is tomorrow", "An event you have a ticket or a seat for is tomorrow.", "/my-tickets"),
  },
  EVENT_REMINDER_MORNING: {
    key: "event-reminder-morning",
    version: 1,
    channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Your event is today", "An event you have a ticket or a seat for is today.", "/my-tickets"),
  },
  EVENT_FEEDBACK_REQUEST: {
    key: "event-feedback-request",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "How was the event?", "Tell the organizer how the event went. It takes a few seconds.", "/my-tickets"),
  },
  EVENT_FEEDBACK_DIGEST: {
    key: "event-feedback-digest",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "New feedback on your event", "People who went to your event answered how it was.", "/organizer/events"),
  },
  EVENT_FEEDBACK_REMOVED: {
    key: "event-feedback-removed",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "A comment on your event was taken down", "Our team took down a comment shown on your event page after a report.", "/organizer/events"),
  },
  EVENT_FEEDBACK_REPLY: {
    key: "event-feedback-reply",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "The organizer replied to your comment", "The organizer of an event you went to replied to what you said about it.", "/my-tickets"),
  },

  REFUND_REQUESTED: {
    key: "refund-requested",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "your event");
      const what = payload.kind === "STALL" ? "a stall booking" : "a ticket";
      return {
        title: `Refund request for ${title}`,
        body: `Someone asked for a refund on ${what} for ${title}. Review it in Payments and approve or decline it.`,
        actionUrl: "/organizer/payments",
      };
    },
  },
  PAYMENT_DISPUTE_OPENED: {
    key: "payment-dispute-opened",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const respondBy = stringValue(payload, "respondBy", "");
      return {
        title: "A customer disputed a payment",
        body: `A customer's bank has disputed one of your payments. Send your evidence in your payment provider's dashboard${respondBy ? ` before ${respondBy}` : " before the deadline"}, or the money is taken back. Details are on the Payments page.`,
        actionUrl: "/organizer/payments",
      };
    },
  },
  ORGANIZER_NUDGE_FIRST_EVENT: {
    key: "organizer-nudge-first-event",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: () => ({
      title: "Ready to create your first event?",
      body: "Your ExhibitTix organizer account is set up. Creating an event takes a few minutes: add the details, set up tickets, and publish when you're ready. The Help centre has a step-by-step article.",
      actionUrl: "/help/create-and-publish-an-event",
    }),
  },
  ORGANIZER_NUDGE_PUBLISH: {
    key: "organizer-nudge-publish",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "Your event");
      return {
        title: "Your event is still a draft",
        body: `${title} is not visible to visitors yet. Finish the checklist on your dashboard and publish it when you're ready.`,
        actionUrl: "/organizer/events",
      };
    },
  },
  ORGANIZER_PENDING_REMINDER: {
    key: "organizer-pending-reminder",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const applications = Math.max(0, Math.floor(Number(payload.applications) || 0));
      const refundRequests = Math.max(0, Math.floor(Number(payload.refundRequests) || 0));
      const parts: string[] = [];
      if (applications > 0) parts.push(`${applications} exhibitor application${applications === 1 ? "" : "s"}`);
      if (refundRequests > 0) parts.push(`${refundRequests} refund request${refundRequests === 1 ? "" : "s"}`);
      return {
        title: "Requests are waiting for you",
        body: `${parts.length > 0 ? parts.join(" and ") : "Some requests"} ${applications + refundRequests === 1 ? "has" : "have"} been waiting for your answer for 3 days or more. People are waiting on your decision, so please take a look.`,
        actionUrl: applications > 0 ? "/organizer/exhibitions" : "/organizer/payments",
      };
    },
  },
  ORGANIZER_STALL_PAID: {
    key: "organizer-stall-paid", version: 1, channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Stall paid", "An exhibitor paid for a stall.", "/organizer/payments"),
  },
  ORGANIZER_STALL_PLAN_MISSED: {
    key: "organizer-stall-plan-missed", version: 1, channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Stall payment missed", "An exhibitor missed a stall payment.", "/organizer/payments"),
  },
  ORGANIZER_STALL_PLAN_RELEASED: {
    key: "organizer-stall-plan-released", version: 1, channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Stall is free again", "A stall was freed because a payment was missed.", "/organizer/payments"),
  },
  STALL_INSTALMENT_REMINDER: {
    key: "stall-instalment-reminder", version: 1, channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Stall payment due", "A payment for your stall is due.", "/exhibitor-dashboard/participations"),
  },
  STALL_INSTALMENT_PAID: {
    key: "stall-instalment-paid", version: 1, channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Stall payment received", "We received a payment for your stall.", "/exhibitor-dashboard/participations"),
  },
  STALL_PLAN_RELEASED: {
    key: "stall-plan-released", version: 1, channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Your stall was released", "A stall payment was missed, so the stall was released.", "/exhibitor-dashboard/participations"),
  },
  ORGANIZER_TICKET_SOLD: {
    key: "organizer-ticket-sold", version: 1, channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Tickets sold", "Someone bought tickets for your event.", "/organizer/payments"),
  },
  ORGANIZER_TICKETS_LOW: {
    key: "organizer-tickets-low", version: 1, channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Tickets are running low", "Tickets for your event are running low.", "/organizer/events"),
  },
  ORGANIZER_STALLS_LOW: {
    key: "organizer-stalls-low", version: 1, channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Few stalls left", "Your exhibition has few stalls left.", "/organizer/exhibitions"),
  },
  EXHIBITOR_JOINS_EVENT: {
    key: "exhibitor-joins-event", version: 1, channels: ["IN_APP", "EMAIL", "PUSH"],
    render: ({ payload }) => renderFollowerTemplate(payload, "An exhibitor you follow has a new place", "An exhibitor you follow will be at an expo.", "/following"),
  },
  ORGANIZER_DAILY_SUMMARY: {
    key: "organizer-daily-summary", version: 1, channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Yesterday on ExhibitTix", "Your summary for yesterday is ready.", "/organizer"),
  },
  EVENT_CHECKOUT_REMINDER: {
    key: "event-checkout-reminder",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "an event");
      return {
        title: `You left tickets for ${title} behind`,
        body: `Your hold on tickets for ${title} ran out before payment. Tickets are still on sale, so you can pick them again whenever you're ready.`,
        actionUrl: stringValue(payload, "actionUrl", "/events"),
      };
    },
  },
  EVENT_ORGANIZER_MESSAGE: {
    key: "event-organizer-message",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "your event");
      const organizer = stringValue(payload, "organizerName", "The organizer");
      return {
        title: `${stringValue(payload, "subject", "A message")} (${title})`,
        body: `${organizer} sent a message about ${title}:\n\n${stringValue(payload, "message", "")}\n\nThis message was written by the organizer, not by ExhibitTix.`,
        actionUrl: stringValue(payload, "actionUrl", "/events"),
      };
    },
  },
  EVENT_WAITLIST_SPOT: {
    key: "event-waitlist-spot",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "an event");
      const ticket = stringValue(payload, "ticketName", "tickets");
      return {
        title: `A ${ticket} ticket for ${title} is available`,
        body: `You asked to be told when ${ticket} tickets for ${title} free up, and some have. They are first come, first served and are not held for you, so book soon.`,
        actionUrl: stringValue(payload, "actionUrl", "/events"),
      };
    },
  },
  EVENT_SALES_OPEN: {
    key: "event-sales-open",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "an event");
      const price = stringValue(payload, "priceFrom", "Tickets");
      return {
        title: `Tickets for ${title} are on sale`,
        body: `You asked us to tell you when tickets for ${title} go on sale, and they just have. ${price}. Popular tickets can go fast, so book soon.`,
        actionUrl: stringValue(payload, "actionUrl", "/events"),
      };
    },
  },
  EVENT_REVIEW_APPROVED: {
    key: "event-review-approved",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "your event");
      return {
        title: `${title} is approved`,
        body: `Our team has reviewed ${title}. You can publish it now. Your later events will not need this review.`,
        actionUrl: stringValue(payload, "actionUrl", "/organizer/events"),
      };
    },
  },
  EVENT_REVIEW_REJECTED: {
    key: "event-review-rejected",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "your event");
      const reason = stringValue(payload, "reason", "");
      return {
        title: `${title} needs changes before it can go live`,
        body: `Our team reviewed ${title} and could not approve it yet.${reason ? ` Reason: ${reason}` : ""} Fix this and publish again to send it back for review.`,
        actionUrl: stringValue(payload, "actionUrl", "/organizer/events"),
      };
    },
  },
  EVENT_SEAT_CHANGED: {
    key: "event-seat-changed",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "your event");
      const seat = stringValue(payload, "seatLabel", "a new seat");
      return {
        title: `Your seat for ${title} has changed`,
        body: payload.byHolder
          ? `You changed your seat for ${title}. Your new seat: ${seat}. Your QR code is the same. If you saved or printed the ticket, download it again so it shows the new seat.`
          : `The organizer moved your seat for ${title}. Your new seat: ${seat}. Your ticket and QR code are the same; the new seat is shown on your ticket.`,
        actionUrl: stringValue(payload, "actionUrl", "/my-tickets"),
      };
    },
  },
  EVENT_SEAT_FRIEND_JOINED: {
    key: "event-seat-friend-joined",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "your event");
      const friend = stringValue(payload, "friend", "A friend");
      const seat = stringValue(payload, "seatLabel", "a seat");
      const left = Number(stringValue(payload, "left", "0")) || 0;
      return {
        title: `${friend} has a ticket for ${title}`,
        body: `${friend} bought ${seat} of the seats you keep together. ${left === 0 ? "Everyone has a ticket now." : `${left} ${left === 1 ? "seat is" : "seats are"} still waiting for your friends.`}`,
        actionUrl: stringValue(payload, "actionUrl", "/my-tickets"),
      };
    },
  },
  EVENT_SEAT_GROUP_ENDED: {
    key: "event-seat-group-ended",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "your event");
      const bought = Number(stringValue(payload, "bought", "0")) || 0;
      return {
        title: `The seats kept for your friends at ${title} are free again`,
        body: `${bought === 0 ? "Nobody bought a seat in time" : `${bought} ${bought === 1 ? "seat was" : "seats were"} bought and ${bought === 1 ? "that ticket stays" : "those tickets stay"} valid`}. The time to pay for the other seats is over, so anyone can buy them now.`,
        actionUrl: stringValue(payload, "actionUrl", "/my-tickets"),
      };
    },
  },
  // A counter sale or guest ticket the organizer took back.
  EVENT_TICKET_TAKEN_BACK: {
    key: "event-ticket-taken-back",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => renderFollowerTemplate(payload, "Your ticket was cancelled", "The organizer cancelled your ticket. Its QR code no longer works at the door.", "/my-tickets"),
  },
  EVENT_SEAT_LOST: {
    key: "event-seat-lost",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "your event");
      const count = stringValue(payload, "count", "1");
      return {
        title: `A paid ticket for ${title} has no seat`,
        body: `${count} ticket${count === "1" ? " was" : "s were"} paid after the seat hold ran out and no free seat was left in that price band. The buyer has a valid ticket without a seat. Open the seat map to give them a seat.`,
        actionUrl: stringValue(payload, "actionUrl", "/organizer/events"),
      };
    },
  },
  EVENT_HELD_BY_ADMIN: {
    key: "event-held-by-admin",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "Your event");
      const reason = stringValue(payload, "reason", "");
      return {
        title: `${title} is on hold`,
        body: `The ExhibitTix team has taken ${title} off sale while it is reviewed.${reason ? ` Reason: ${reason}.` : ""} Nobody was refunded and your bookings are untouched. Contact support to have it reviewed.`,
        actionUrl: "/organizer/events",
      };
    },
  },
  PLATFORM_ANNOUNCEMENT: {
    key: "platform-announcement",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => ({
      title: stringValue(payload, "title", "A message from ExhibitTix"),
      body: stringValue(payload, "message", ""),
      actionUrl: "/",
    }),
  },
  ORGANIZER_SUSPENDED: {
    key: "organizer-suspended",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const reason = stringValue(payload, "reason", "");
      return {
        title: "Your organizer account is suspended",
        body: `The ExhibitTix team has suspended your organizer account.${reason ? ` Reason: ${reason}.` : ""} Your live events are off sale and payouts are paused. Nobody was refunded and existing bookings are untouched. Contact support to have it reviewed.`,
        actionUrl: "/organizer/events",
      };
    },
  },
  ORGANIZER_REACTIVATED: {
    key: "organizer-reactivated",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: () => ({
      title: "Your organizer account is active again",
      body: "The suspension on your organizer account is lifted. Events that were taken off sale because of it are on sale again and payouts can continue.",
      actionUrl: "/organizer/events",
    }),
  },
  EVENT_HOLD_RELEASED: {
    key: "event-hold-released",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "Your event");
      return {
        title: `${title} is back on`,
        body: `The review of ${title} is finished and the hold is lifted. If it was published before, it is on sale again.`,
        actionUrl: "/organizer/events",
      };
    },
  },
  PAYOUT_PAID: {
    key: "payout-paid",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const amount = stringValue(payload, "amount", "");
      const reference = stringValue(payload, "bankReference", "");
      return {
        title: "Your payout has been paid",
        body: `We have sent ${amount ? `₹${amount}` : "your payout"} to your bank account.${reference ? ` Bank reference: ${reference}.` : ""} Banks can take a few hours to show it.`,
        actionUrl: "/organizer/payments",
      };
    },
  },
  PAYOUT_DECLINED: {
    key: "payout-declined",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const amount = stringValue(payload, "amount", "");
      const reason = stringValue(payload, "reason", "");
      return {
        title: "Your payout request was declined",
        body: `${amount ? `₹${amount} is` : "The money is"} back in your available balance.${reason ? ` Reason: ${reason.slice(0, 300)}` : ""} You can fix the problem and request it again.`,
        actionUrl: "/organizer/payments",
      };
    },
  },
  REFUND_REQUEST_DECIDED: {
    key: "refund-request-decided",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const approved = payload.approved === true;
      const note = stringValue(payload, "note", "");
      const noteSentence = note ? ` Organizer's note: "${note.slice(0, 300)}"` : "";
      return {
        title: approved ? "Your refund was approved" : "Your refund request was declined",
        body: approved
          ? `The organizer approved your refund and we've started it. Banks usually take 5 to 7 working days to show it.${noteSentence}`
          : `The organizer declined your refund request.${noteSentence}`,
        actionUrl: payload.kind === "STALL" ? "/exhibitor-dashboard/participations" : "/my-tickets",
      };
    },
  },
  EVENT_SCHEDULE_CHANGED_ATTENDEE: {
    key: "event-schedule-changed-attendee",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "An event you booked");
      return {
        title: `${title}: new date or venue`,
        body: `${title} has changed. ${scheduleChangeSummary(payload)} Your tickets stay valid. If the new plan doesn't work for you, contact the organizer about a refund.`,
        actionUrl: "/my-tickets",
      };
    },
  },
  EVENT_SCHEDULE_CHANGED_EXHIBITOR: {
    key: "event-schedule-changed-exhibitor",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "An exhibition you applied to");
      return {
        title: `${title}: new date or venue`,
        body: `${title} has changed. ${scheduleChangeSummary(payload)} Your stall booking is unchanged. If the new plan doesn't work for you, contact the organizer.`,
        actionUrl: "/exhibitor-dashboard/participations",
      };
    },
  },

  EVENT_CANCELLED_EXHIBITOR: {
    key: "event-cancelled-exhibitor",
    version: 1,
    channels: ["IN_APP", "EMAIL"],
    render: ({ payload }) => {
      const title = stringValue(payload, "eventTitle", "An exhibition you applied to");
      return {
        title: `${title} has been cancelled`,
        body: `The organizer has cancelled ${title}. Your participation is cancelled and any stall payment is being refunded in full to the original payment method. Banks usually take 5 to 7 working days to show it.${cancellationReasonSentence(payload)}`,
        actionUrl: "/exhibitor-dashboard/participations",
      };
    },
  },
};

export function getNotificationTemplate(eventType: string): NotificationTemplate | null {
  return NOTIFICATION_TEMPLATES[eventType] ?? null;
}

export function renderNotificationTemplate(context: NotificationTemplateContext) {
  const template = getNotificationTemplate(context.eventType);
  if (!template) return null;
  return { template, content: template.render(context) };
}
