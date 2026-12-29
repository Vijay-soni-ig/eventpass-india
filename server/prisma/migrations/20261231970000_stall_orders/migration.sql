-- CreateEnum
CREATE TYPE "StallOrderStatus" AS ENUM ('NEW', 'PAID', 'HANDED_OVER', 'CANCELLED');

-- CreateTable
CREATE TABLE "stall_shops" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "exhibitorBusinessId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "open" BOOLEAN NOT NULL DEFAULT false,
    "upiId" VARCHAR(100),
    "payeeName" VARCHAR(100),
    "lastNumber" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stall_shops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stall_shop_items" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "soldOut" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stall_shop_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stall_orders" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "requestKey" TEXT NOT NULL,
    "userId" TEXT,
    "customerName" VARCHAR(40) NOT NULL,
    "lines" JSONB NOT NULL,
    "total" DECIMAL(10,2) NOT NULL,
    "upiId" VARCHAR(100) NOT NULL,
    "payeeName" VARCHAR(100) NOT NULL,
    "status" "StallOrderStatus" NOT NULL DEFAULT 'NEW',
    "saidPaidAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "paidById" TEXT,
    "handedOverAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stall_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stall_shops_token_key" ON "stall_shops"("token");

-- CreateIndex
CREATE INDEX "stall_shops_exhibitorBusinessId_idx" ON "stall_shops"("exhibitorBusinessId");

-- CreateIndex
CREATE UNIQUE INDEX "stall_shops_eventId_exhibitorBusinessId_key" ON "stall_shops"("eventId", "exhibitorBusinessId");

-- CreateIndex
CREATE INDEX "stall_shop_items_shopId_createdAt_idx" ON "stall_shop_items"("shopId", "createdAt");

-- CreateIndex
CREATE INDEX "stall_orders_shopId_status_createdAt_idx" ON "stall_orders"("shopId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "stall_orders_userId_idx" ON "stall_orders"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "stall_orders_shopId_number_key" ON "stall_orders"("shopId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "stall_orders_shopId_requestKey_key" ON "stall_orders"("shopId", "requestKey");

-- AddForeignKey
ALTER TABLE "stall_shops" ADD CONSTRAINT "stall_shops_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stall_shops" ADD CONSTRAINT "stall_shops_exhibitorBusinessId_fkey" FOREIGN KEY ("exhibitorBusinessId") REFERENCES "exhibitor_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stall_shop_items" ADD CONSTRAINT "stall_shop_items_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "stall_shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stall_orders" ADD CONSTRAINT "stall_orders_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "stall_shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stall_orders" ADD CONSTRAINT "stall_orders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stall_orders" ADD CONSTRAINT "stall_orders_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

