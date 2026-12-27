
import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { outsideOwnOutlet } from "../utils/outlet-scope";

function isDuplicateError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

// CREATE OUTLET
export async function createOutlet(req: Request, res: Response) {
  try {
    const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
    const code = typeof req.body.code === "string"
      ? req.body.code.trim().toUpperCase()
      : "";

    if (!name || !code) {
      return res.status(400).json({
        success: false,
        message: "Outlet name and code are required"
      });
    }

    const outlet = await prisma.outlet.create({
      data: {
        name,
        code,
        companyId: req.user!.companyId
      },
      select: {
        id: true,
        name: true,
        code: true,
        companyId: true,
        isActive: true,
        createdAt: true
      }
    });

    return res.status(201).json({ success: true, data: outlet });
  } catch (error) {
    if (isDuplicateError(error)) {
      return res.status(409).json({
        success: false,
        message: "Outlet code already exists in this company"
      });
    }

    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Unable to create outlet"
    });
  }
}

// READ ALL OUTLETS
export async function getOutlets(req: Request, res: Response) {
  try {
    const outlets = await prisma.outlet.findMany({
      where: { companyId: req.user!.companyId },
      select: {
        id: true,
        name: true,
        code: true,
        companyId: true,
        isActive: true,
        createdAt: true
      },
      orderBy: { createdAt: "desc" }
    });

    return res.json({ success: true, data: outlets });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch outlets"
    });
  }
}

// READ OUTLET BY ID
export async function getOutletById(req: Request, res: Response) {
  try {
    const outlet = await prisma.outlet.findFirst({
      where: {
        id: String(req.params.id),
        companyId: req.user!.companyId
      },
      select: {
        id: true,
        name: true,
        code: true,
        companyId: true,
        isActive: true,
        createdAt: true
      }
    });

    if (!outlet) {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    return res.json({ success: true, data: outlet });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch outlet"
    });
  }
}

// UPDATE OUTLET
export async function updateOutlet(req: Request, res: Response) {
  try {
    const id = String(req.params.id);
    if (outsideOwnOutlet(req, id)) {
      return res.status(403).json({ success: false, message: "You cannot access this outlet" });
    }
    const data: { name?: string; code?: string } = {};

    if (req.body.name !== undefined) {
      if (typeof req.body.name !== "string" || !req.body.name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Valid outlet name is required"
        });
      }
      data.name = req.body.name.trim();
    }

    if (req.body.code !== undefined) {
      if (typeof req.body.code !== "string" || !req.body.code.trim()) {
        return res.status(400).json({
          success: false,
          message: "Valid outlet code is required"
        });
      }
      data.code = req.body.code.trim().toUpperCase();
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({
        success: false,
        message: "Provide outlet name or code to update"
      });
    }

    const existing = await prisma.outlet.findFirst({
      where: { id, companyId: req.user!.companyId }
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    const outlet = await prisma.outlet.update({
      where: { id },
      data,
      select: {
        id: true,
        name: true,
        code: true,
        companyId: true,
        isActive: true,
        createdAt: true
      }
    });

    return res.json({ success: true, data: outlet });
  } catch (error) {
    if (isDuplicateError(error)) {
      return res.status(409).json({
        success: false,
        message: "Outlet code already exists in this company"
      });
    }

    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Unable to update outlet"
    });
  }
}

// SOFT DELETE / DEACTIVATE OUTLET
export async function deactivateOutlet(req: Request, res: Response) {
  try {
    const id = String(req.params.id);
    if (outsideOwnOutlet(req, id)) {
      return res.status(403).json({ success: false, message: "You cannot access this outlet" });
    }

    const existing = await prisma.outlet.findFirst({
      where: {
        id,
        companyId: req.user!.companyId
      }
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    if (!existing.isActive) {
      return res.status(400).json({
        success: false,
        message: "Outlet is already inactive"
      });
    }

    const outlet = await prisma.outlet.update({
      where: { id },
      data: { isActive: false },
      select: {
        id: true,
        name: true,
        code: true,
        companyId: true,
        isActive: true
      }
    });

    return res.json({
      success: true,
      message: "Outlet deactivated successfully",
      data: outlet
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Unable to deactivate outlet"
    });
  }
}
