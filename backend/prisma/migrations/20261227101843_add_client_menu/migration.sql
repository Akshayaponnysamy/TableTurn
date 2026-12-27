-- CreateTable
CREATE TABLE "ClientMenuItem" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sourceRow" INTEGER NOT NULL,
    "clientItemCode" TEXT,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "gstRate" TEXT,
    "kitchenLabel" TEXT,
    "timing" TEXT,
    "comboItems" TEXT,
    "dailyLimitText" TEXT,
    "sourceActiveStatus" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientMenuItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientOutletMenuPrice" (
    "id" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "clientMenuItemId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "price" DECIMAL(10,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientOutletMenuPrice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientMenuItem_companyId_category_idx" ON "ClientMenuItem"("companyId", "category");

-- CreateIndex
CREATE INDEX "ClientMenuItem_companyId_clientItemCode_idx" ON "ClientMenuItem"("companyId", "clientItemCode");

-- CreateIndex
CREATE UNIQUE INDEX "ClientMenuItem_companyId_sourceRow_key" ON "ClientMenuItem"("companyId", "sourceRow");

-- CreateIndex
CREATE UNIQUE INDEX "ClientMenuItem_id_companyId_key" ON "ClientMenuItem"("id", "companyId");

-- CreateIndex
CREATE INDEX "ClientOutletMenuPrice_clientMenuItemId_idx" ON "ClientOutletMenuPrice"("clientMenuItemId");

-- CreateIndex
CREATE UNIQUE INDEX "ClientOutletMenuPrice_outletId_clientMenuItemId_key" ON "ClientOutletMenuPrice"("outletId", "clientMenuItemId");

-- AddForeignKey
ALTER TABLE "ClientMenuItem" ADD CONSTRAINT "ClientMenuItem_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientOutletMenuPrice" ADD CONSTRAINT "ClientOutletMenuPrice_outletId_companyId_fkey" FOREIGN KEY ("outletId", "companyId") REFERENCES "Outlet"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientOutletMenuPrice" ADD CONSTRAINT "ClientOutletMenuPrice_clientMenuItemId_companyId_fkey" FOREIGN KEY ("clientMenuItemId", "companyId") REFERENCES "ClientMenuItem"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;
