-- CreateEnum
CREATE TYPE "PongalBookingStatus" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "PongalPaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'REFUNDED');

-- CreateTable
CREATE TABLE "PongalEvent" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "eventDate" DATE NOT NULL,
    "bookingOpenDate" DATE NOT NULL,
    "bookingCloseDate" DATE NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PongalEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PongalMenuItem" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PongalMenuItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PongalOutletMenuItem" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "price" DECIMAL(10,2),
    "isAvailable" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PongalOutletMenuItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PongalSlot" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "reservedQuantity" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PongalSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PongalBooking" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "clientRequestId" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "customerPhone" TEXT NOT NULL,
    "status" "PongalBookingStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "advancePaymentStatus" "PongalPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "balancePaymentStatus" "PongalPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "totalAmount" DECIMAL(10,2) NOT NULL,
    "advanceAmount" DECIMAL(10,2) NOT NULL,
    "balanceAmount" DECIMAL(10,2) NOT NULL,
    "reservationExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PongalBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PongalBookingItem" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "lineTotal" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PongalBookingItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PongalEvent_companyId_isActive_idx" ON "PongalEvent"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "PongalEvent_eventDate_idx" ON "PongalEvent"("eventDate");

-- CreateIndex
CREATE UNIQUE INDEX "PongalEvent_id_companyId_key" ON "PongalEvent"("id", "companyId");

-- CreateIndex
CREATE INDEX "PongalMenuItem_eventId_isActive_sortOrder_idx" ON "PongalMenuItem"("eventId", "isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "PongalMenuItem_id_eventId_companyId_key" ON "PongalMenuItem"("id", "eventId", "companyId");

-- CreateIndex
CREATE INDEX "PongalOutletMenuItem_eventId_outletId_isAvailable_idx" ON "PongalOutletMenuItem"("eventId", "outletId", "isAvailable");

-- CreateIndex
CREATE UNIQUE INDEX "PongalOutletMenuItem_eventId_outletId_menuItemId_key" ON "PongalOutletMenuItem"("eventId", "outletId", "menuItemId");

-- CreateIndex
CREATE INDEX "PongalSlot_outletId_startsAt_isActive_idx" ON "PongalSlot"("outletId", "startsAt", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "PongalSlot_id_eventId_companyId_outletId_key" ON "PongalSlot"("id", "eventId", "companyId", "outletId");

-- CreateIndex
CREATE UNIQUE INDEX "PongalSlot_eventId_outletId_startsAt_key" ON "PongalSlot"("eventId", "outletId", "startsAt");

-- CreateIndex
CREATE INDEX "PongalBooking_companyId_outletId_status_idx" ON "PongalBooking"("companyId", "outletId", "status");

-- CreateIndex
CREATE INDEX "PongalBooking_slotId_status_idx" ON "PongalBooking"("slotId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PongalBooking_id_eventId_companyId_key" ON "PongalBooking"("id", "eventId", "companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PongalBooking_companyId_reference_key" ON "PongalBooking"("companyId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "PongalBooking_eventId_outletId_clientRequestId_key" ON "PongalBooking"("eventId", "outletId", "clientRequestId");

-- CreateIndex
CREATE INDEX "PongalBookingItem_bookingId_idx" ON "PongalBookingItem"("bookingId");

-- AddForeignKey
ALTER TABLE "PongalEvent" ADD CONSTRAINT "PongalEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalMenuItem" ADD CONSTRAINT "PongalMenuItem_eventId_companyId_fkey" FOREIGN KEY ("eventId", "companyId") REFERENCES "PongalEvent"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalOutletMenuItem" ADD CONSTRAINT "PongalOutletMenuItem_eventId_companyId_fkey" FOREIGN KEY ("eventId", "companyId") REFERENCES "PongalEvent"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalOutletMenuItem" ADD CONSTRAINT "PongalOutletMenuItem_outletId_companyId_fkey" FOREIGN KEY ("outletId", "companyId") REFERENCES "Outlet"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalOutletMenuItem" ADD CONSTRAINT "PongalOutletMenuItem_menuItemId_eventId_companyId_fkey" FOREIGN KEY ("menuItemId", "eventId", "companyId") REFERENCES "PongalMenuItem"("id", "eventId", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalSlot" ADD CONSTRAINT "PongalSlot_eventId_companyId_fkey" FOREIGN KEY ("eventId", "companyId") REFERENCES "PongalEvent"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalSlot" ADD CONSTRAINT "PongalSlot_outletId_companyId_fkey" FOREIGN KEY ("outletId", "companyId") REFERENCES "Outlet"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalBooking" ADD CONSTRAINT "PongalBooking_eventId_companyId_fkey" FOREIGN KEY ("eventId", "companyId") REFERENCES "PongalEvent"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalBooking" ADD CONSTRAINT "PongalBooking_outletId_companyId_fkey" FOREIGN KEY ("outletId", "companyId") REFERENCES "Outlet"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalBooking" ADD CONSTRAINT "PongalBooking_slotId_eventId_companyId_outletId_fkey" FOREIGN KEY ("slotId", "eventId", "companyId", "outletId") REFERENCES "PongalSlot"("id", "eventId", "companyId", "outletId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalBookingItem" ADD CONSTRAINT "PongalBookingItem_bookingId_eventId_companyId_fkey" FOREIGN KEY ("bookingId", "eventId", "companyId") REFERENCES "PongalBooking"("id", "eventId", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PongalBookingItem" ADD CONSTRAINT "PongalBookingItem_menuItemId_eventId_companyId_fkey" FOREIGN KEY ("menuItemId", "eventId", "companyId") REFERENCES "PongalMenuItem"("id", "eventId", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Pongal data integrity checks
ALTER TABLE "PongalEvent"
ADD CONSTRAINT "PongalEvent_booking_window_check"
CHECK (
    "bookingOpenDate" <= "bookingCloseDate"
    AND "bookingCloseDate" <= "eventDate"
);

ALTER TABLE "PongalOutletMenuItem"
ADD CONSTRAINT "PongalOutletMenuItem_price_nonnegative_check"
CHECK ("price" IS NULL OR "price" >= 0);

ALTER TABLE "PongalSlot"
ADD CONSTRAINT "PongalSlot_capacity_positive_check"
CHECK ("capacity" > 0);

ALTER TABLE "PongalSlot"
ADD CONSTRAINT "PongalSlot_reserved_quantity_check"
CHECK (
    "reservedQuantity" >= 0
    AND "reservedQuantity" <= "capacity"
);

ALTER TABLE "PongalSlot"
ADD CONSTRAINT "PongalSlot_time_window_check"
CHECK ("endsAt" > "startsAt");

ALTER TABLE "PongalBooking"
ADD CONSTRAINT "PongalBooking_amounts_check"
CHECK (
    "totalAmount" > 0
    AND "advanceAmount" >= 0
    AND "balanceAmount" >= 0
    AND "advanceAmount" <= "totalAmount"
    AND "balanceAmount" = "totalAmount" - "advanceAmount"
    AND "advanceAmount" = ROUND("totalAmount" / 2, 2)
);

ALTER TABLE "PongalBooking"
ADD CONSTRAINT "PongalBooking_customer_details_check"
CHECK (
    LENGTH(BTRIM("customerName")) > 0
    AND LENGTH(BTRIM("customerPhone")) > 0
    AND LENGTH(BTRIM("reference")) > 0
    AND LENGTH(BTRIM("clientRequestId")) > 0
);

ALTER TABLE "PongalBookingItem"
ADD CONSTRAINT "PongalBookingItem_quantity_positive_check"
CHECK ("quantity" > 0);

ALTER TABLE "PongalBookingItem"
ADD CONSTRAINT "PongalBookingItem_amounts_check"
CHECK (
    "unitPrice" > 0
    AND "lineTotal" = "unitPrice" * "quantity"
);

-- Public event identifier
ALTER TABLE "PongalEvent"
ADD COLUMN "slug" TEXT NOT NULL;

CREATE UNIQUE INDEX "PongalEvent_slug_key"
ON "PongalEvent"("slug");

-- Independent Pongal kitchen preparation lifecycle
CREATE TYPE "PongalKitchenStatus" AS ENUM (
    'NOT_QUEUED',
    'QUEUED',
    'PREPARING',
    'READY',
    'COLLECTED',
    'CANCELLED'
);

ALTER TABLE "PongalBooking"
ADD COLUMN "kitchenStatus" "PongalKitchenStatus"
NOT NULL DEFAULT 'NOT_QUEUED';
