-- In-app notice types for "the event moved" (ticket holders / registrants and exhibitors), and
-- EVENT_TICKETS_CONFIRMED, which the ticket confirmation email already sends but whose in-app
-- notice had no enum value to be stored under.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'EVENT_SCHEDULE_CHANGED_ATTENDEE';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'EVENT_SCHEDULE_CHANGED_EXHIBITOR';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'EVENT_TICKETS_CONFIRMED';
