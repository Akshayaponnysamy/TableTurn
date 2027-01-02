import { Request, Response } from "express";
import { OrderStatus } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";
import {
  createOrder,
  OrderValidationError
} from "../services/order.service";
import {
  StockUnavailableError,
  getBusinessDate
} from "../services/inventory.service";
import { emitToOutlet, emitToRooms, emitToStation } from "../lib/socket";
import { updateOrderStatus, cancelOrderSafely } from "../services/order-lifecycle.service";

const orderInclude = {
  items: {
    include: {
      menuItem: true,
      station: true
    }
  }
};

function canAccessOutlet(user: any, outletId: string) {
  return user.role === "OWNER" || user.role === "ADMIN" || !user.outletId || user.outletId === outletId;
}

/** Keeps only known, short text fields from the request body. */
function readDetails(body: any) {
  const details: Record<string, string> = {};
  for (const key of ["customerName", "customerPhone", "paymentMode", "source", "orderType"]) {
    const value = body?.[key];
    if (typeof value === "string" && value.trim()) details[key] = value.trim().slice(0, 100);
  }
  return details;
}

/** An order this user already created with the same request id, if any. */
function findReplay(req: Request, outletId: string, clientRequestId: string) {
  return prisma.order.findFirst({
    where: {
      outletId,
      clientRequestId,
      createdById: req.user!.id,
      outlet: { companyId: req.user!.companyId }
    },
    include: orderInclude
  });
}

async function emitOrderUpdate(order: any, event: string) {
  const stationIds = (order.items ?? [])
    .map((item: any) => item.stationId)
    .filter((id: any): id is string => Boolean(id));

  emitToRooms(order.outletId, stationIds, event, order);
}

function emitNewTickets(order: any) {
  const stationIds = new Set<string>(
    (order.items ?? [])
      .map((item: any) => item.stationId)
      .filter((id: any): id is string => Boolean(id))
  );

  for (const stationId of stationIds) {
    emitToStation(stationId, "new-ticket", {
      outletId: order.outletId,
      stationId,
      orderId: order.id
    });
  }
}

/**
 * Tells screens about a saved change. The change is already committed, so a
 * failure here is logged and never turns the request into an error.
 */
async function announce(order: any, event: string) {
  try {
    const inventory = await prisma.outletMenuItem.findMany({
      where: {
        id: {
          in: order.items.map((item: { outletMenuItemId: string }) => item.outletMenuItemId)
        }
      },
      select: {
        id: true,
        menuItemId: true,
        stockCount: true,
        dailyLimit: true,
        dailySold: true,
        businessDate: true,
        isAvailable: true,
        assignedStationId: true
      }
    });

    emitToOutlet(order.outletId, "inventory:updated", {
      outletId: order.outletId,
      items: inventory
    });
  } catch (error) {
    console.error("Inventory broadcast:", error);
  }

  await emitOrderUpdate(order, event);
}

export async function createOrderController(
  req: Request,
  res: Response
) {
  const requestId =
    typeof req.body?.clientRequestId === "string"
      ? req.body.clientRequestId.trim().slice(0, 100) || undefined
      : undefined;

  try {
    const { outletId, items } = req.body ?? {};

    if (
      typeof outletId !== "string" ||
      !outletId.trim() ||
      !Array.isArray(items) ||
      items.length === 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Outlet and order items are required"
      });
    }

    if (requestId) {
      const existing = await findReplay(req, outletId.trim(), requestId);
      if (existing) {
        return res.json({ success: true, message: "Order already created", data: existing });
      }
    }

    const order = await createOrder(
      {
        outletId: outletId.trim(),
        items,
        clientRequestId: requestId,
        details: readDetails(req.body)
      },
      {
        id: req.user!.id,
        companyId: req.user!.companyId,
        outletId: req.user!.outletId,
        role: req.user!.role
      }
    );

    await announce(order, "order:created");
    try {
      emitNewTickets(order);
    } catch (error) {
      console.error("Kitchen ticket broadcast:", error);
    }

    return res.status(201).json({
      success: true,
      message: "Order created successfully",
      data: order
    });
  } catch (error) {
    // A simultaneous retry may have lost the race to its twin.
    if (requestId && typeof req.body.outletId === "string") {
      const existing = await findReplay(req, req.body.outletId.trim(), requestId).catch(() => null);
      if (existing) {
        return res.json({ success: true, message: "Order already created", data: existing });
      }
    }

    if (error instanceof StockUnavailableError) {
      return res.status(409).json({
        success: false,
        message: error.message
      });
    }

    if (error instanceof OrderValidationError) {
      const status =
        error.message === "Outlet not found" ? 404 :
        error.message === "You cannot access this outlet" ? 403 :
        400;

      return res.status(status).json({
        success: false,
        message: error.message
      });
    }

    console.error("Create order error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create order"
    });
  }
}

// Till: list all orders for an outlet.
export async function getOutletOrdersController(
  req: Request,
  res: Response
) {
  try {
    const outletId = String(req.params.outletId);

    if (!canAccessOutlet(req.user!, outletId)) {
      return res.status(403).json({
        success: false,
        message: "You cannot access this outlet"
      });
    }

    const outlet = await prisma.outlet.findFirst({
      where: {
        id: outletId,
        companyId: req.user!.companyId,
        isActive: true
      }
    });

    if (!outlet) {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    const status = req.query.status
      ? String(req.query.status).toUpperCase()
      : undefined;

    if (
      status &&
      !Object.values(OrderStatus).includes(status as OrderStatus)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid order status"
      });
    }

    const from = req.query.from
      ? new Date(String(req.query.from))
      : undefined;

    const to = req.query.to
      ? new Date(String(req.query.to))
      : undefined;

    if (
      (from && Number.isNaN(from.getTime())) ||
      (to && Number.isNaN(to.getTime())) ||
      (from && to && from > to)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid date range"
      });
    }

    const orders = await prisma.order.findMany({
      where: {
        outletId,
        ...(status && { status: status as OrderStatus }),
        ...((from || to) && {
          createdAt: {
            ...(from && { gte: from }),
            ...(to && { lte: to })
          }
        })
      },
      include: orderInclude,
      orderBy: {
        createdAt: "desc"
      },
      take: 200
    });

    return res.json({
      success: true,
      count: orders.length,
      data: orders
    });
  } catch (error) {
    console.error("Get outlet orders error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch orders"
    });
  }
}

// Kitchen: get orders assigned to a particular station.
export async function getKitchenQueueController(
  req: Request,
  res: Response
) {
  try {
    const outletId = String(req.params.outletId);
    const stationId = String(req.params.stationId);

    if (!canAccessOutlet(req.user!, outletId)) {
      return res.status(403).json({
        success: false,
        message: "You cannot access this outlet"
      });
    }

    const station = await prisma.station.findFirst({
      where: {
        id: stationId,
        outletId,
        companyId: req.user!.companyId,
        isActive: true
      }
    });

    if (!station) {
      return res.status(404).json({
        success: false,
        message: "Kitchen station not found"
      });
    }

    const orders = await prisma.order.findMany({
      where: {
        outletId,
        status: {
          in: [
            OrderStatus.PENDING,
            OrderStatus.ACCEPTED,
            OrderStatus.PREPARING,
            OrderStatus.READY
          ]
        },
        items: {
          some: {
            stationId
          }
        }
      },
      include: {
        items: {
          where: {
            stationId
          },
          include: {
            menuItem: true,
            station: true
          }
        }
      },
      orderBy: {
        createdAt: "asc"
      },
      take: 200
    });

    return res.json({
      success: true,
      stationId,
      count: orders.length,
      data: orders
    });
  } catch (error) {
    console.error("Kitchen queue error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch kitchen queue"
    });
  }
}

// Update order status using the allowed lifecycle.

export async function updateOrderStatusController(
  req: Request,
  res: Response
) {
  try {
    const orderId = String(req.params.orderId);
    const { status } = req.body;

    if (
      typeof status !== "string" ||
      !Object.values(OrderStatus).includes(status as OrderStatus)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid order status"
      });
    }

    const result = await updateOrderStatus(
      orderId,
      req.user!.companyId,
      req.user!.outletId,
      status as OrderStatus,
      req.user!.role
    );

    if (result.kind === "NOT_FOUND") {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    if (result.kind === "FORBIDDEN") {
      return res.status(403).json({
        success: false,
        message: "You cannot access this order"
      });
    }

    if (result.kind !== "SUCCESS") {
      return res.status(409).json({
        success: false,
        message: "Order status changed or transition is not allowed"
      });
    }

    await emitOrderUpdate(result.order, "order:status_updated");

    return res.json({
      success: true,
      message: "Order status updated",
      data: result.order
    });
  } catch (error) {
    console.error("Update order status error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update order status"
    });
  }
}

export async function cancelOrderController(
  req: Request,
  res: Response
) {
  try {
    const orderId = String(req.params.orderId);

    const result = await cancelOrderSafely(
      orderId,
      req.user!.companyId,
      req.user!.outletId,
      req.user!.role
    );

    if (result.kind === "NOT_FOUND") {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    if (result.kind === "FORBIDDEN") {
      return res.status(403).json({
        success: false,
        message: "You cannot access this order"
      });
    }

    if (result.kind !== "SUCCESS") {
      return res.status(409).json({
        success: false,
        message: "Order cannot be cancelled or was already changed"
      });
    }

    await announce(result.order, "order:cancelled");

    return res.json({
      success: true,
      message: "Order cancelled and stock restored",
      data: result.order
    });
  } catch (error) {
    console.error("Cancel order error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to cancel order"
    });
  }
}

export async function getOrderController(req: Request, res: Response) {
  try {
    const order = await prisma.order.findFirst({
      where: {
        id: String(req.params.orderId),
        outlet: { companyId: req.user!.companyId }
      },
      include: orderInclude
    });

    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }
    if (!canAccessOutlet(req.user!, order.outletId)) {
      return res.status(403).json({ success: false, message: "You cannot access this outlet" });
    }
    return res.json({ success: true, data: order });
  } catch (error) {
    console.error("Get order:", error);
    return res.status(500).json({ success: false, message: "Unable to fetch the order" });
  }
}
