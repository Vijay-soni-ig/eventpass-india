-- Managed payments: tell the organizer when a payout is paid or declined.
ALTER TYPE "NotificationType" ADD VALUE 'PAYOUT_PAID';
ALTER TYPE "NotificationType" ADD VALUE 'PAYOUT_DECLINED';
