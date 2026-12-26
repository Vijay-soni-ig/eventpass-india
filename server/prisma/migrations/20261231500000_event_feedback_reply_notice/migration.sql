-- Tell the person who wrote a comment when the organizer replies to it.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'EVENT_FEEDBACK_REPLY';
