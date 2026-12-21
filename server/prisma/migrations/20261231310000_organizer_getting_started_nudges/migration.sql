-- Two one-time getting-started emails to new organizers: create a first event, and publish a draft.
ALTER TYPE "NotificationType" ADD VALUE 'ORGANIZER_NUDGE_FIRST_EVENT';
ALTER TYPE "NotificationType" ADD VALUE 'ORGANIZER_NUDGE_PUBLISH';
