-- CreateEnum
CREATE TYPE "PaymentAccountMode" AS ENUM ('test', 'live');

-- CreateEnum
CREATE TYPE "PaymentAccountStatus" AS ENUM ('connected', 'disconnected');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "paymentAccountId" TEXT;

-- CreateTable
CREATE TABLE "organizer_payment_accounts" (
    "id" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'razorpay',
    "keyId" TEXT NOT NULL,
    "keySecretEncrypted" TEXT NOT NULL,
    "webhookSecretEncrypted" TEXT NOT NULL,
    "mode" "PaymentAccountMode" NOT NULL,
    "status" "PaymentAccountStatus" NOT NULL DEFAULT 'connected',
    "verifiedAt" TIMESTAMP(3),
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disconnectedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organizer_payment_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organizer_payment_accounts_organizerId_key" ON "organizer_payment_accounts"("organizerId");

-- CreateIndex
CREATE INDEX "payments_paymentAccountId_idx" ON "payments"("paymentAccountId");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_paymentAccountId_fkey" FOREIGN KEY ("paymentAccountId") REFERENCES "organizer_payment_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizer_payment_accounts" ADD CONSTRAINT "organizer_payment_accounts_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

