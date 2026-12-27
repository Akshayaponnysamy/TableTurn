import { Request, Response } from "express";
import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";

async function validateOutletAccess(
  outletId: string,
  companyId: string,
  staffOutletId: string | null,
  staffRole: string
) {
  const isOwnerOrAdmin = ["OWNER", "ADMIN"].includes(
    staffRole.toUpperCase()
  );

  if (
    staffOutletId &&
    staffOutletId !== outletId &&
    !isOwnerOrAdmin
  ) {
    return { forbidden: true, outlet: null };
  }

  const outlet = await prisma.outlet.findFirst({
    where: {
      id: outletId,
      companyId,
      isActive: true
    },
    select: {
      id: true,
      name: true,
      code: true
    }
  });

  return {
    forbidden: false,
    outlet
  };
}

export async function getClientMenu(req: Request, res: Response) {
  try {
    const outletId =
      typeof req.query.outletId === "string"
        ? req.query.outletId.trim()
        : "";

    if (!outletId) {
      return res.status(400).json({
        success: false,
        message: "outletId query parameter is required"
      });
    }

    const access = await validateOutletAccess(
      outletId,
      req.user!.companyId,
      req.user!.outletId,
      req.user!.role
    );

    if (access.forbidden) {
      return res.status(403).json({
        success: false,
        message: "You can only access your assigned outlet"
      });
    }

    if (!access.outlet) {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    const items = await prisma.clientMenuItem.findMany({
      where: {
        companyId: req.user!.companyId
      },
      include: {
        outletPrices: {
          where: {
            outletId,
            companyId: req.user!.companyId
          },
          select: {
            id: true,
            price: true,
            isAvailable: true,
            updatedAt: true
          }
        }
      },
      orderBy: [
        { category: "asc" },
        { name: "asc" },
        { sourceRow: "asc" }
      ]
    });

    return res.json({
      success: true,
      outlet: access.outlet,
      count: items.length,
      data: items
    });
  } catch (error) {
    console.error("Get client menu:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch client menu"
    });
  }
}

export async function updateClientOutletMenuPrice(
  req: Request,
  res: Response
) {
  try {
    const itemId = String(req.params.itemId);
    const outletId = String(req.params.outletId);
    const { price, isAvailable } = req.body ?? {};

    if (price === undefined && isAvailable === undefined) {
      return res.status(400).json({
        success: false,
        message: "Provide price or isAvailable to update"
      });
    }

    if (
      price !== undefined &&
      price !== null &&
      (!Number.isFinite(Number(price)) || Number(price) < 0)
    ) {
      return res.status(400).json({
        success: false,
        message: "Price must be a non-negative number or null"
      });
    }

    if (
      isAvailable !== undefined &&
      typeof isAvailable !== "boolean"
    ) {
      return res.status(400).json({
        success: false,
        message: "isAvailable must be a boolean"
      });
    }

    const access = await validateOutletAccess(
      outletId,
      req.user!.companyId,
      req.user!.outletId,
      req.user!.role
    );

    if (access.forbidden) {
      return res.status(403).json({
        success: false,
        message: "You can only update your assigned outlet"
      });
    }

    if (!access.outlet) {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    const item = await prisma.clientMenuItem.findFirst({
      where: {
        id: itemId,
        companyId: req.user!.companyId
      },
      select: {
        id: true,
        name: true
      }
    });

    if (!item) {
      return res.status(404).json({
        success: false,
        message: "Client menu item not found"
      });
    }

    const updateData: Prisma.ClientOutletMenuPriceUpdateInput = {};

    if (price !== undefined) {
      updateData.price =
        price === null ? null : new Prisma.Decimal(price);
    }

    if (isAvailable !== undefined) {
      updateData.isAvailable = isAvailable;
    }

    const result = await prisma.clientOutletMenuPrice.upsert({
      where: {
        outletId_clientMenuItemId: {
          outletId,
          clientMenuItemId: itemId
        }
      },
      create: {
        outletId,
        clientMenuItemId: itemId,
        companyId: req.user!.companyId,
        price:
          price === undefined || price === null
            ? null
            : new Prisma.Decimal(price),
        isAvailable:
          isAvailable === undefined ? false : isAvailable
      },
      update: updateData
    });

    return res.json({
      success: true,
      message: "Outlet menu price and availability updated",
      data: result
    });
  } catch (error) {
    console.error("Update client outlet menu price:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update outlet menu item"
    });
  }
}

