
import { linkClientMenu } from "../services/client-menu-link.service";
import { Request, Response } from "express";
import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";
import { emitToOutlet } from "../lib/socket";

/** Tells every outlet selling this item to reload its menu. */
async function announceMenuChange(menuItemId: string) {
  const rows = await prisma.outletMenuItem.findMany({
    where: { menuItemId },
    select: { outletId: true }
  }).catch(() => []);

  for (const { outletId } of rows) {
    emitToOutlet(outletId, "inventory:updated", { outletId, items: [] });
  }
}

export async function createMenuItem(req: Request, res: Response) {
  try {
    const { name, description, category, price } = req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      price === undefined ||
      !Number.isFinite(Number(price)) ||
      Number(price) <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid name and price are required"
      });
    }

    const item = await prisma.$transaction(async tx => {
      const created = await tx.menuItem.create({
        data: {
          companyId: req.user!.companyId,
          name: name.trim(),
          description: typeof description === "string" ? description.trim() : null,
          category: typeof category === "string" ? category.trim() : null,
          price: new Prisma.Decimal(price)
        }
      });
      await linkClientMenu(tx, req.user!.companyId, created.id);
      return created;
    });

    return res.status(201).json({
      success: true,
      message: "Menu item created successfully",
      data: item
    });
  } catch (error) {
    console.error("Create menu item:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to create menu item"
    });
  }
}

export async function getMenuItems(req: Request, res: Response) {
  try {
    const items = await prisma.menuItem.findMany({
      where: {
        companyId: req.user!.companyId,
        ...(req.query.includeInactive !== "true" && {
          isActive: true
        })
      },
      orderBy: [
        { category: "asc" },
        { name: "asc" }
      ]
    });

    return res.json({
      success: true,
      count: items.length,
      data: items
    });
  } catch (error) {
    console.error("Get menu items:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch menu items"
    });
  }
}

export async function updateMenuItem(req: Request, res: Response) {
  try {
    const { name, description, category, price, isActive } = req.body;

    const existing = await prisma.menuItem.findFirst({
      where: {
        id: String(req.params.id),
        companyId: req.user!.companyId
      }
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found"
      });
    }

    const data: Prisma.MenuItemUpdateInput = {};

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Invalid menu name"
        });
      }
      data.name = name.trim();
    }

    if (description !== undefined) {
      data.description =
        typeof description === "string" ? description.trim() : null;
    }

    if (category !== undefined) {
      data.category =
        typeof category === "string" ? category.trim() : null;
    }

    if (price !== undefined) {
      if (!Number.isFinite(Number(price)) || Number(price) <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid price"
        });
      }
      data.price = new Prisma.Decimal(price);
    }

    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isActive must be boolean"
        });
      }
      data.isActive = isActive;
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid fields provided"
      });
    }

    const updated = await prisma.menuItem.update({
      where: { id: existing.id },
      data
    });

    await announceMenuChange(updated.id);

    return res.json({
      success: true,
      message: "Menu item updated successfully",
      data: updated
    });
  } catch (error) {
    console.error("Update menu item:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update menu item"
    });
  }
}

export async function deactivateMenuItem(req: Request, res: Response) {
  try {
    const result = await prisma.menuItem.updateMany({
      where: {
        id: String(req.params.id),
        companyId: req.user!.companyId
      },
      data: { isActive: false }
    });

    if (result.count === 0) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found"
      });
    }

    await announceMenuChange(String(req.params.id));

    return res.json({
      success: true,
      message: "Menu item deactivated successfully"
    });
  } catch (error) {
    console.error("Deactivate menu item:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to deactivate menu item"
    });
  }
}
