import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";
import {
  deductStock,
  StockUnavailableError
} from "./inventory.service";

interface OrderItemInput {
  clientMenuItemId: string;
  quantity: number;
}

interface CreateOrderInput {
  outletId: string;
  items: OrderItemInput[];
  clientRequestId?: string;
  details?: OrderDetails;
}

export interface OrderDetails {
  customerName?: string;
  customerPhone?: string;
  paymentMode?: string;
  source?: string;
  orderType?: string;
}

interface OrderUser {
  id: string;
  companyId: string;
  outletId: string | null;
  role?: string;

}

export class OrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderValidationError";
  }
}

const MAX_TRANSACTION_ATTEMPTS = 8;

/**
 * True when the database aborted the transaction because another one touched the
 * same rows. Prisma reports this as P2034, but for raw SQL (the stock update) as
 * P2010 with the PostgreSQL code: serialization failure or deadlock.
 */
function isTransactionConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === "P2034") return true;

  return (
    error.code === "P2010" &&
    ["40001", "40P01"].includes(String(error.meta?.code))
  );
}

/**
 * Orders of one outlet compete for the same stock rows, so this instance runs
 * them one at a time. Serializable transactions still protect the database
 * when several instances are running.
 */
const outletQueues = new Map<string, Promise<unknown>>();

export function createOrder(
  input: CreateOrderInput,
  user: OrderUser
) {
  const key = `${user.companyId}:${input.outletId}`;
  const result = (outletQueues.get(key) ?? Promise.resolve())
    .then(() => createOrderInTransaction(input, user));
  const tail = result.catch(() => {}).then(() => {
    if (outletQueues.get(key) === tail) outletQueues.delete(key);
  });
  outletQueues.set(key, tail);
  return result;
}

async function createOrderInTransaction(
  input: CreateOrderInput,
  user: OrderUser
) {
  if (
    !input.outletId ||
    !Array.isArray(input.items) ||
    input.items.length === 0
  ) {
    throw new OrderValidationError(
      "Outlet and order items are required"
    );
  }

  if (user.outletId && user.outletId !== input.outletId && user.role !== "OWNER" && user.role !== "ADMIN") {
    throw new OrderValidationError(
      "You cannot access this outlet"
    );
  }

  const quantities = new Map<string, number>();

  for (const item of input.items) {
    if (
      typeof item.clientMenuItemId !== "string" ||
      !item.clientMenuItemId.trim() ||
      !Number.isInteger(item.quantity) ||
      item.quantity <= 0
    ) {
      throw new OrderValidationError(
        "Invalid client menu item or quantity"
      );
    }

    const totalQuantity =
      (quantities.get(item.clientMenuItemId) ?? 0) +
      item.quantity;

    if (!Number.isSafeInteger(totalQuantity)) {
      throw new OrderValidationError("Invalid order quantity");
    }

    quantities.set(item.clientMenuItemId, totalQuantity);
  }

  // Lock stock rows in the same order for every basket, so that two orders with
  // the same items cannot deadlock.
  const sorted = [...quantities].sort(([a], [b]) => a.localeCompare(b));
  quantities.clear();
  for (const [key, value] of sorted) quantities.set(key, value);

  for (
    let attempt = 1;
    attempt <= MAX_TRANSACTION_ATTEMPTS;
    attempt++
  ) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const outlet = await tx.outlet.findFirst({
            where: {
              id: input.outletId,
              companyId: user.companyId,
              isActive: true
            }
          });

          if (!outlet) {
            throw new OrderValidationError("Outlet not found");
          }

          const orderItems: {
            menuItemId: string;
            outletMenuItemId: string;
            stationId: string | null;
            quantity: number;
            unitPrice: Prisma.Decimal;
          }[] = [];

          let totalAmount = new Prisma.Decimal(0);
          let gst = new Prisma.Decimal(0);

          for (const [clientMenuItemId, quantity] of quantities) {
            const clientMenuItem =
              await tx.clientMenuItem.findFirst({
                where: {
                  id: clientMenuItemId,
                  companyId: user.companyId,
                  isActive: true,
                  operationalMenuItemId: {
                    not: null
                  }
                },
                include: {
                  outletPrices: {
                    where: {
                      outletId: outlet.id,
                      companyId: user.companyId
                    }
                  }
                }
              });

            if (!clientMenuItem?.operationalMenuItemId) {
              throw new OrderValidationError(
                "Menu item is inactive or not mapped to an operational item"
              );
            }

            const branchPrice =
              clientMenuItem.outletPrices[0];

            if (
              !branchPrice ||
              branchPrice.price === null ||
              !branchPrice.isAvailable
            ) {
              throw new OrderValidationError(
                "Menu item is not priced or available at this outlet"
              );
            }

            const inventory =
              await tx.outletMenuItem.findFirst({
                where: {
                  outletId: outlet.id,
                  menuItemId:
                    clientMenuItem.operationalMenuItemId,
                  menuItem: {
                    companyId: user.companyId,
                    isActive: true
                  }
                },
                include: {
                  menuItem: true,
                  station: true
                }
              });

            if (!inventory) {
              throw new StockUnavailableError(
                "Inventory has not been configured for this item at this outlet"
              );
            }

            if (
              inventory.station &&
              (
                !inventory.station.isActive ||
                inventory.station.outletId !== outlet.id
              )
            ) {
              throw new OrderValidationError(
                "Assigned kitchen station is inactive"
              );
            }

            await deductStock(
              tx,
              inventory.id,
              quantity
            );

            const unitPrice = new Prisma.Decimal(
              branchPrice.price.toString()
            );

            const lineTotal = unitPrice.mul(quantity);
            totalAmount = totalAmount.add(lineTotal);

            // Same rule as the till: the item's GST rate is added on top of the price.
            const rate = Number(String(clientMenuItem.gstRate ?? "").replace("%", "").trim());
            if (Number.isFinite(rate) && rate > 0) {
              gst = gst.add(lineTotal.mul(rate).div(100));
            }

            orderItems.push({
              menuItemId:
                clientMenuItem.operationalMenuItemId,
              outletMenuItemId: inventory.id,
              stationId: inventory.assignedStationId,
              quantity,
              unitPrice
            });
          }

          return tx.order.create({
            data: {
              outletId: outlet.id,
              createdById: user.id,
              clientRequestId: input.clientRequestId,
              ...input.details,
              status: "PENDING",
              totalAmount,
              gstAmount: gst.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
              items: {
                create: orderItems
              }
            },
            include: {
              items: {
                include: {
                  menuItem: true,
                  station: true
                }
              }
            }
          });
        },
        {
          isolationLevel:
            Prisma.TransactionIsolationLevel.Serializable
        }
      );
    } catch (error) {
      if (
        isTransactionConflict(error) &&
        attempt < MAX_TRANSACTION_ATTEMPTS
      ) {
        // Short random back-off so competing tills do not collide again.
        await new Promise(resolve => setTimeout(resolve, Math.random() * 50 * attempt));
        continue;
      }

      throw error;
    }
  }

  throw new Error("Order transaction failed after retries");
}