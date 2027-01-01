-- CreateEnum
CREATE TYPE "PongalBookingStatus" AS ENUM ('BOOKED', 'COLLECTED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "PongalSettings" (
    "companyId" TEXT NOT NULL,
    "collectionDates" TEXT[],
    "bookingOpenDate" TEXT NOT NULL,
    "bookingCloseDate" TEXT NOT NULL,
    "slots" TEXT[],
    "outletIds" TEXT[],
    "thaliPrice" DECIMAL(10,2),
    "advancePercent" INTEGER,
    "slotLimit" INTEGER,
    "dailyLimit" INTEGER,
    "onlineBookingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "unpaidExpiryMinutes" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PongalSettings_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "PongalBooking" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "collectionDate" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "totalAmount" DECIMAL(10,2) NOT NULL,
    "advanceAmount" DECIMAL(10,2) NOT NULL,
    "advancePaidAt" TIMESTAMP(3),
    "balancePaidAt" TIMESTAMP(3),
    "status" "PongalBookingStatus" NOT NULL DEFAULT 'BOOKED',
    "source" TEXT NOT NULL,
    "clientRequestId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PongalBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PongalCapacity" (
    "outletId" TEXT NOT NULL,
    "collectionDate" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "booked" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PongalCapacity_pkey" PRIMARY KEY ("outletId","collectionDate","slot")
);

-- CreateIndex
CREATE INDEX "PongalBooking_companyId_collectionDate_idx" ON "PongalBooking"("companyId", "collectionDate");

-- CreateIndex
CREATE INDEX "PongalBooking_outletId_collectionDate_slot_idx" ON "PongalBooking"("outletId", "collectionDate", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "PongalBooking_companyId_token_key" ON "PongalBooking"("companyId", "token");

-- CreateIndex
CREATE UNIQUE INDEX "PongalBooking_outletId_clientRequestId_key" ON "PongalBooking"("outletId", "clientRequestId");

-- AddForeignKey
ALTER TABLE "PongalSettings" ADD CONSTRAINT "PongalSettings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalBooking" ADD CONSTRAINT "PongalBooking_outletId_companyId_fkey" FOREIGN KEY ("outletId", "companyId") REFERENCES "Outlet"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalCapacity" ADD CONSTRAINT "PongalCapacity_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

