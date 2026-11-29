-- Stall reservations and payments now require kycWorkflowStatus = 'verified'.
-- Businesses that were verified under the legacy kycStatus flag (before the
-- document review workflow existed) would otherwise be locked out of booking.
-- Only moves businesses that have not entered the workflow at all.
UPDATE "exhibitor_businesses"
SET "kycWorkflowStatus" = 'verified'
WHERE "kycStatus" = 'verified'
  AND "kycWorkflowStatus" = 'pending';
