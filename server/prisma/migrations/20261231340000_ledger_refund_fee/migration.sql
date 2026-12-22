-- The payment fee Razorpay keeps when a payment is refunded, charged to the organizer on its own ledger line.
ALTER TYPE "LedgerEntryType" ADD VALUE 'REFUND_FEE';
