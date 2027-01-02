import { linkClientMenu } from "../services/client-menu-link.service";
import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { canAccessAnyOutlet } from "../utils/outlet-scope";
import { getBusinessDate } from "../services/inventory.service";
import { emitToOutlet } from "../lib/socket";

function validCount(value: unknown): value is number {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0;
}

function sameBusinessDate(a: Date, b: Date): boolean {
  return a.getTime() === b.getTime();
}

async function findOutlet(outletId: string, companyId: string) {
  return prisma.outlet.findFirst({
    where: {
      id: outletId,
      companyId,
      isActive: true
    }
  });
}

function broadcast(outletId: string, item: unknown) {
  emitToOutlet(outletId, "inventory:updated", {
    outletId,
    items: [item]
  });
}

// GET /api/v1/inventory/outlet/:outletId
export async function getOutletInventory(
  req: Request,
  res: Response
) {
  try {
    const outletId = String(req.params.outletId);

    if (!canAccessAnyOutlet(req.user!.role) && req.user!.outletId && req.user!.outletId !== outletId) {
      return res.status(403).json({
        success: false,
        message: "You cannot access this outlet"
      });
    }

    const outlet = await findOutlet(
      outletId,
      req.user!.companyId
    );

    if (!outlet) {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    const businessDate = getBusinessDate();

    const inventory = await prisma.outletMenuItem.findMany({
      where: {
        outletId,
        menuItem: {
          companyId: req.user!.companyId
        }
      },
      include: {
        menuItem: true,
        station: true
      },
      orderBy: {
        menuItem: {
          name: "asc"
        }
      }
    });

    const data = inventory.map(item => {
      const previousBusinessDay =
        item.businessDate < businessDate;

      const dailySold = previousBusinessDay
        ? 0
        : item.dailySold;

      return {
        ...item,
        dailySold,
        businessDate,
        isAvailable:
          item.stockCount > 0 &&
          (item.dailyLimit === null ||
            dailySold < item.dailyLimit) &&
          (previousBusinessDay || item.isAvailable)
      };
    });

    return res.json({
      success: true,
      count: data.length,
      data
    });
  } catch (error) {
    console.error("Get inventory:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch inventory"
    });
  }
}

// POST /api/v1/inventory/assign
export async function assignMenuToOutlet(
  req: Request,
  res: Response
) {
  try {
    const {
      outletId,
      menuItemId,
      stockCount,
      dailyLimit,
      assignedStationId
    } = req.body;

    if (
      typeof outletId !== "string" ||
      typeof menuItemId !== "string" ||
      !outletId.trim() ||
      !menuItemId.trim() ||
      !validCount(stockCount) ||
      (
        dailyLimit !== undefined &&
        dailyLimit !== null &&
        !validCount(dailyLimit)
      ) ||
      (
        assignedStationId !== undefined &&
        assignedStationId !== null &&
        typeof assignedStationId !== "string"
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid inventory assignment data"
      });
    }

    if (!canAccessAnyOutlet(req.user!.role) && req.user!.outletId && req.user!.outletId !== outletId) {
      return res.status(403).json({
        success: false,
        message: "You cannot access this outlet"
      });
    }

    const result = await prisma.$transaction(async tx => {
      const outlet = await tx.outlet.findFirst({
        where: {
          id: outletId,
          companyId: req.user!.companyId,
          isActive: true
        }
      });

      if (!outlet) throw new Error("OUTLET_NOT_FOUND");

      const menuItem = await tx.menuItem.findFirst({
        where: {
          id: menuItemId,
          companyId: req.user!.companyId,
          isActive: true
        }
      });

      if (!menuItem) throw new Error("MENU_NOT_FOUND");

      if (assignedStationId) {
        const station = await tx.station.findFirst({
          where: {
            id: assignedStationId,
            outletId,
            companyId: req.user!.companyId,
            isActive: true
          }
        });

        if (!station) throw new Error("INVALID_STATION");
      }

      // Hold the row so an order cannot change the daily count between this read
      // and the write below.
      await tx.$queryRaw`
        SELECT "id" FROM "OutletMenuItem"
        WHERE "outletId" = ${outletId} AND "menuItemId" = ${menuItemId}
        FOR UPDATE
      `;
      // Read the clock only now: we may have waited for an order past 06:00.
      const businessDate = getBusinessDate();

      const existing = await tx.outletMenuItem.findUnique({
        where: {
          outletId_menuItemId: {
            outletId,
            menuItemId
          }
        }
      });

      const dailySold =
        existing &&
        sameBusinessDate(existing.businessDate, businessDate)
          ? existing.dailySold
          : 0;

      const nextLimit =
        dailyLimit === undefined
          ? existing?.dailyLimit ?? null
          : dailyLimit;

      const nextStation =
        assignedStationId === undefined
          ? existing?.assignedStationId ?? null
          : assignedStationId;

      const available =
        stockCount > 0 &&
        (nextLimit === null || dailySold < nextLimit);

      await linkClientMenu(tx, req.user!.companyId, menuItemId, outletId);

      return tx.outletMenuItem.upsert({
        where: {
          outletId_menuItemId: {
            outletId,
            menuItemId
          }
        },
        create: {
          outletId,
          menuItemId,
          stockCount,
          dailyLimit: nextLimit,
          dailySold,
          businessDate,
          isAvailable: available,
          assignedStationId: nextStation
        },
        update: {
          stockCount,
          dailyLimit: nextLimit,
          dailySold,
          businessDate,
          isAvailable: available,
          assignedStationId: nextStation
        },
        include: {
          menuItem: true,
          station: true
        }
      });
    });

    broadcast(outletId, result);

    return res.json({
      success: true,
      message: "Menu assigned to outlet successfully",
      data: result
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "";

    if (message === "OUTLET_NOT_FOUND") {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    if (message === "MENU_NOT_FOUND") {
      return res.status(404).json({
        success: false,
        message: "Active menu item not found"
      });
    }

    if (message === "INVALID_STATION") {
      return res.status(400).json({
        success: false,
        message: "Invalid kitchen station"
      });
    }

    console.error("Assign inventory:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to assign menu to outlet"
    });
  }
}

// PATCH /api/v1/inventory/outlet/:outletId/:inventoryId
export async function updateOutletInventory(
  req: Request,
  res: Response
) {
  try {
    const outletId = String(req.params.outletId);
    const inventoryId = String(req.params.inventoryId);

    const {
      stockCount,
      dailyLimit,
      isAvailable,
      assignedStationId
    } = req.body;

    if (
      !canAccessAnyOutlet(req.user!.role) &&
      req.user!.outletId &&
      req.user!.outletId !== outletId
    ) {
      return res.status(403).json({
        success: false,
        message: "You cannot access this outlet"
      });
    }

    if (
      stockCount === undefined &&
      dailyLimit === undefined &&
      isAvailable === undefined &&
      assignedStationId === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "At least one field is required"
      });
    }

    if (
      stockCount !== undefined &&
      !validCount(stockCount)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid stock count"
      });
    }

    if (
      dailyLimit !== undefined &&
      dailyLimit !== null &&
      !validCount(dailyLimit)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid daily limit"
      });
    }

    if (
      isAvailable !== undefined &&
      typeof isAvailable !== "boolean"
    ) {
      return res.status(400).json({
        success: false,
        message: "isAvailable must be boolean"
      });
    }

    if (
      assignedStationId !== undefined &&
      assignedStationId !== null &&
      typeof assignedStationId !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid station ID"
      });
    }

    const result = await prisma.$transaction(async tx => {
      const outlet = await tx.outlet.findFirst({
        where: {
          id: outletId,
          companyId: req.user!.companyId,
          isActive: true
        }
      });

      if (!outlet) throw new Error("OUTLET_NOT_FOUND");

      await tx.$queryRaw`
        SELECT "id" FROM "OutletMenuItem"
        WHERE "id" = ${inventoryId} AND "outletId" = ${outletId}
        FOR UPDATE
      `;
      const businessDate = getBusinessDate();

      const current = await tx.outletMenuItem.findFirst({
        where: {
          id: inventoryId,
          outletId,
          menuItem: {
            companyId: req.user!.companyId
          }
        }
      });

      if (!current) throw new Error("INVENTORY_NOT_FOUND");

      if (assignedStationId) {
        const station = await tx.station.findFirst({
          where: {
            id: assignedStationId,
            outletId,
            companyId: req.user!.companyId,
            isActive: true
          }
        });

        if (!station) throw new Error("INVALID_STATION");
      }

      const dailySold =
        current.businessDate < businessDate
          ? 0
          : current.dailySold;

      const nextStock =
        stockCount === undefined
          ? current.stockCount
          : stockCount;

      const nextLimit =
        dailyLimit === undefined
          ? current.dailyLimit
          : dailyLimit;

      const naturallyAvailable =
        nextStock > 0 &&
        (nextLimit === null || dailySold < nextLimit);

      // A new business day clears yesterday's sold-out flag. Within a day only
      // isAvailable: true does, so a restock never undoes a staff "sold out".
      const wasAvailable =
        current.businessDate < businessDate || current.isAvailable;

      const nextAvailability =
        isAvailable === false
          ? false
          : naturallyAvailable && (isAvailable === true || wasAvailable);

      return tx.outletMenuItem.update({
        where: { id: current.id },
        data: {
          ...(stockCount !== undefined && { stockCount }),
          ...(dailyLimit !== undefined && { dailyLimit }),
          ...(assignedStationId !== undefined && {
            assignedStationId
          }),
          dailySold,
          businessDate,
          isAvailable: nextAvailability
        },
        include: {
          menuItem: true,
          station: true
        }
      });
    });

    broadcast(outletId, result);

    return res.json({
      success: true,
      message: "Inventory updated successfully",
      data: result
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "";

    if (
      message === "OUTLET_NOT_FOUND" ||
      message === "INVENTORY_NOT_FOUND"
    ) {
      return res.status(404).json({
        success: false,
        message: "Outlet or inventory item not found"
      });
    }

    if (message === "INVALID_STATION") {
      return res.status(400).json({
        success: false,
        message: "Invalid kitchen station"
      });
    }

    console.error("Update inventory:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update inventory"
    });
  }
}
