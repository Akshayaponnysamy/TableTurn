/*
  Warnings:

  - A unique constraint covering the columns `[operationalMenuItemId,companyId]` on the table `ClientMenuItem` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[id,companyId]` on the table `MenuItem` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "ClientMenuItem" ADD COLUMN     "operationalMenuItemId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ClientMenuItem_operationalMenuItemId_companyId_key" ON "ClientMenuItem"("operationalMenuItemId", "companyId");

-- CreateIndex
CREATE UNIQUE INDEX "MenuItem_id_companyId_key" ON "MenuItem"("id", "companyId");

-- AddForeignKey
ALTER TABLE "ClientMenuItem" ADD CONSTRAINT "ClientMenuItem_operationalMenuItemId_companyId_fkey" FOREIGN KEY ("operationalMenuItemId", "companyId") REFERENCES "MenuItem"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;
