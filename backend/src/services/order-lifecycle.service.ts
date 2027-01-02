import { Prisma, OrderStatus } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";
import { getBusinessDate } from "./inventory.service";

const orderInclude = {
  items: {
    include: {
      menuItem: true,
      station: true
    }
  }
};

const transitions: Partial<Record<OrderStatus, OrderStatus>> = {
  PENDING: OrderStatus.ACCEPTED,
  ACCEPTED: OrderStatus.PREPARING,
  PREPARING: OrderStatus.READY,
  READY: OrderStatus.SERVED
};

type Result =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "CONFLICT" }
  | { kind: "INVALID_TRANSITION" }
  | { kind: "SUCCESS"; order: any };

async function retrySerializable<T>(
  operation: () => Promise<T>
): Promise<T> {
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const conflict =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034";

      if (!conflict || attempt === 8) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.random() * 50 * attempt));
    }
  }

  throw new Error("Transaction retries exhausted");
}

export async function updateOrderStatus(
  orderId: string,
  companyId: string,
  outletId: string | null,
  nextStatus: OrderStatus,
  role?: string

): Promise<Result> {
  return retrySerializable(() =>
    prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: {
          id: orderId,
          outlet: { companyId }
        }
      });

      if (!order) return { kind: "NOT_FOUND" };

      if (outletId && order.outletId !== outletId && role !== "OWNER" && role !== "ADMIN") {
        return { kind: "FORBIDDEN" };
      }

      if (transitions[order.status] !== nextStatus) {
        return { kind: "INVALID_TRANSITION" };
      }

      // Compare-and-set: only one concurrent request can update
      // this order from its current status.
      const changed = await tx.order.updateMany({
        where: {
          id: order.id,
          status: order.status
        },
        data: {
          status: nextStatus
        }
      });

      if (changed.count !== 1) {
        return { kind: "CONFLICT" };
      }

      const updated = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: orderInclude
      });

      return { kind: "SUCCESS", order: updated };
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable
    })
  );
}

export async function cancelOrderSafely(
  orderId: string,
  companyId: string,
  outletId: string | null,
  role?: string

): Promise<Result> {
  return retrySerializable(() =>
    prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: {
          id: orderId,
          outlet: { companyId }
        },
        include: { items: true }
      });

      if (!order) return { kind: "NOT_FOUND" };

      if (outletId && order.outletId !== outletId && role !== "OWNER" && role !== "ADMIN") {
        return { kind: "FORBIDDEN" };
      }

      if (
        order.status !== OrderStatus.PENDING &&
        order.status !== OrderStatus.ACCEPTED
      ) {
        return { kind: "INVALID_TRANSITION" };
      }

      // Claim cancellation before restoring stock.
      // A second request cannot claim the same order.
      const claimed = await tx.order.updateMany({
        where: {
          id: order.id,
          status: {
            in: [OrderStatus.PENDING, OrderStatus.ACCEPTED]
          }
        },
        data: {
          status: OrderStatus.CANCELLED
        }
      });

      if (claimed.count !== 1) {
        return { kind: "CONFLICT" };
      }

      // Money already taken for this order: flag it. Refunds follow the client's policy, by hand.
      await tx.payment.updateMany({
        where: { orderId: order.id, status: "PAID" },
        data: { needsRefund: true }
      });

      const today = getBusinessDate();
      const orderDate = getBusinessDate(order.createdAt);

      // Same locking order as order creation.
      const items = [...order.items].sort((a, b) =>
        a.menuItemId.localeCompare(b.menuItemId)
      );

      for (const item of items) {
        const inventory = await tx.outletMenuItem.findUnique({
          where: { id: item.outletMenuItemId }
        });

        if (!inventory) {
          throw new Error(
            `Inventory not found: ${item.outletMenuItemId}`
          );
        }

        const restoredStock =
          inventory.stockCount + item.quantity;

        if (!Number.isSafeInteger(restoredStock)) {
          throw new Error("Restored stock exceeds safe integer limit");
        }

        const inventoryDate = inventory.businessDate;

        // Reset an old business day's counter before restoring stock.
        const inventoryIsOld =
          inventoryDate.getTime() < today.getTime();

        let dailySold = inventory.dailySold;
        let businessDate = inventoryDate;

        if (inventoryIsOld) {
          dailySold = 0;
          businessDate = today;
        } else if (
          inventoryDate.getTime() === today.getTime() &&
          orderDate.getTime() === today.getTime()
        ) {
          dailySold = Math.max(0, dailySold - item.quantity);
        }

        const naturallyAvailable =
          restoredStock > 0 &&
          (
            inventory.dailyLimit === null ||
            dailySold < inventory.dailyLimit
          );

        // Preserve a manual unavailability flag when it was not
        // caused by sold-out stock or a reached daily limit.
        const canReactivate =
          inventoryIsOld ||
          inventory.stockCount <= 0 ||
          (
            inventory.dailyLimit !== null &&
            inventory.dailySold >= inventory.dailyLimit
          );

        const isAvailable =
          naturallyAvailable &&
          (inventory.isAvailable || canReactivate);

        await tx.outletMenuItem.update({
          where: { id: inventory.id },
          data: {
            stockCount: restoredStock,
            dailySold,
            businessDate,
            isAvailable
          }
        });
      }

      const updatedOrder = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: orderInclude
      });

      return {
        kind: "SUCCESS",
        order: updatedOrder
      };
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable
    })
  );
}
