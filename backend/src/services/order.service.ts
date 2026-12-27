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
}

interface OrderUser {
  id: string;
  companyId: string;
  outletId: string | null;
}

export class OrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderValidationError";
  }
}

const MAX_TRANSACTION_ATTEMPTS = 4;

export async function createOrder(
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

  if (user.outletId && user.outletId !== input.outletId) {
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

            totalAmount = totalAmount.add(
              unitPrice.mul(quantity)
            );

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
              status: "PENDING",
              totalAmount,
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
      const isSerializationConflict =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034";

      if (
        isSerializationConflict &&
        attempt < MAX_TRANSACTION_ATTEMPTS
      ) {
        continue;
      }

      throw error;
    }
  }

  throw new Error("Order transaction failed after retries");
}