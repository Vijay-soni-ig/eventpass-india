// A managed-payments fixture for the platform Payouts screen: an organizer who lets ExhibitTix collect for them,
// money they are owed, and one payout request waiting to be paid. Safe to run more than once: it puts the
// payout back to "waiting" each time. The account number is a placeholder (nothing here opens "bank details").
const { PrismaClient } = require("../server/node_modules/@prisma/client");

const prisma = new PrismaClient();
const ORGANIZER_ID = "e2e-managed-organizer";
const PAYMENT_ID = "e2e-managed-payment";
const PAYOUT_ID = "e2e-managed-payout";

async function main() {
  const pricing = await prisma.pricingVersion.findFirst({ where: { active: true } });
  if (!pricing) throw new Error("No active pricing version: run the main seed first");

  await prisma.organizer.upsert({
    where: { id: ORGANIZER_ID },
    update: { name: "E2E Managed Organizer", paymentCollectionMode: "PLATFORM_MANAGED" },
    create: { id: ORGANIZER_ID, name: "E2E Managed Organizer", paymentCollectionMode: "PLATFORM_MANAGED" },
  });
  await prisma.organizerPayoutAccount.upsert({
    where: { organizerId: ORGANIZER_ID },
    update: { verifiedAt: null, verifiedByUserId: null },
    create: { organizerId: ORGANIZER_ID, accountHolderName: "E2E Holder", accountNumberEncrypted: "placeholder", accountNumberLast4: "4321", ifsc: "HDFC0001234", bankName: "HDFC Bank" },
  });
  await prisma.payment.upsert({
    where: { id: PAYMENT_ID },
    update: {},
    create: {
      id: PAYMENT_ID, amount: 2000, baseAmount: 2000, organizerAmount: 1800, platformFeeAmount: 200, platformRevenueAmount: 200,
      status: "paid", provider: "mock", pricingVersionId: pricing.id, collectedForOrganizerId: ORGANIZER_ID,
    },
  });
  const longAgo = new Date("2020-01-01T00:00:00Z");
  await prisma.organizerLedgerEntry.upsert({
    where: { idempotencyKey: `sale:${PAYMENT_ID}` },
    update: {},
    create: { organizerId: ORGANIZER_ID, type: "SALE", amount: 1800, availableAt: longAgo, paymentId: PAYMENT_ID, idempotencyKey: `sale:${PAYMENT_ID}` },
  });
  const destination = { accountHolderName: "E2E Holder", accountNumberMasked: "XXXXXX4321", ifsc: "HDFC0001234", bankName: "HDFC Bank" };
  await prisma.organizerPayout.upsert({
    where: { id: PAYOUT_ID },
    update: { status: "REQUESTED", processedAt: null, processedByUserId: null, bankReference: null, rejectionReason: null },
    create: { id: PAYOUT_ID, organizerId: ORGANIZER_ID, amount: 1200, status: "REQUESTED", destination, accountNumberEncrypted: "placeholder" },
  });
  await prisma.organizerLedgerEntry.upsert({
    where: { idempotencyKey: `payout:${PAYOUT_ID}` },
    update: {},
    create: { organizerId: ORGANIZER_ID, type: "PAYOUT", amount: -1200, availableAt: longAgo, payoutId: PAYOUT_ID, idempotencyKey: `payout:${PAYOUT_ID}` },
  });
}

main().then(() => prisma.$disconnect()).catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
