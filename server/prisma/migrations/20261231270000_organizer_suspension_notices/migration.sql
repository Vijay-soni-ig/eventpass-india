-- Notices to an organizer team when the platform suspends or reactivates the account.
ALTER TYPE "NotificationType" ADD VALUE 'ORGANIZER_SUSPENDED';
ALTER TYPE "NotificationType" ADD VALUE 'ORGANIZER_REACTIVATED';
