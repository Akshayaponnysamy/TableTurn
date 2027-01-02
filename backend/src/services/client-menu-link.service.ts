import { Prisma } from "../generated/prisma/client";

/**
 * New Order only shows client menu items that are linked to an operational item
 * and priced for the branch. Items added in this app (menu screen, CSV import or
 * stock assignment) get that link here. Existing prices are never changed.
 */
export async function linkClientMenu(
  tx: Prisma.TransactionClient,
  companyId: string,
  menuItemId: string,
  outletId?: string
) {
  // One writer per company, so two new items never get the same sourceRow.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"client-menu:" + companyId}))`;

  const item = await tx.menuItem.findFirst({ where: { id: menuItemId, companyId } });
  if (!item) return;

  let client = await tx.clientMenuItem.findFirst({
    where: { companyId, operationalMenuItemId: item.id }
  });

  if (!client) {
    const unlinked = await tx.clientMenuItem.findFirst({
      where: {
        companyId,
        operationalMenuItemId: null,
        name: { equals: item.name, mode: "insensitive" }
      },
      orderBy: { sourceRow: "asc" }
    });

    if (unlinked) {
      client = await tx.clientMenuItem.update({
        where: { id: unlinked.id },
        data: { operationalMenuItemId: item.id, isActive: true }
      });
    } else {
      const last = await tx.clientMenuItem.aggregate({
        where: { companyId },
        _max: { sourceRow: true }
      });
      client = await tx.clientMenuItem.create({
        data: {
          companyId,
          sourceRow: (last._max.sourceRow ?? 0) + 1,
          name: item.name,
          category: item.category,
          isActive: true,
          operationalMenuItemId: item.id
        }
      });
    }
  }

  if (outletId) {
    await tx.clientOutletMenuPrice.createMany({
      data: [{ outletId, clientMenuItemId: client.id, companyId, price: item.price, isAvailable: true }],
      skipDuplicates: true
    });
  }
}
