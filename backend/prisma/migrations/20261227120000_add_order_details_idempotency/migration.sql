ALTER TABLE "Order"
  ADD COLUMN "clientRequestId" TEXT,
  ADD COLUMN "customerName" TEXT,
  ADD COLUMN "customerPhone" TEXT,
  ADD COLUMN "paymentMode" TEXT,
  ADD COLUMN "source" TEXT,
  ADD COLUMN "orderType" TEXT;

CREATE UNIQUE INDEX "Order_outletId_clientRequestId_key" ON "Order"("outletId", "clientRequestId");
