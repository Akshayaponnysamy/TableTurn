import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import { StaffRole } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";
import { outsideOwnOutlet } from "../utils/outlet-scope";

const staffSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  companyId: true,
  outletId: true,
  isActive: true,
  createdAt: true,
  updatedAt: true
};

export async function createStaff(req: Request, res: Response) {
  try {
    const { name, email, password, role, outletId } = req.body;
    const companyId = req.user!.companyId;

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      !name.trim() ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: "Name, email and password are required"
      });
    }

    if (typeof password !== "string" || password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters"
      });
    }

    const selectedRole = role || "CAPTAIN";

    if (!Object.values(StaffRole).includes(selectedRole)) {
      return res.status(400).json({
        success: false,
        message: "Invalid staff role"
      });
    }

    if (
      req.user!.role !== "OWNER" &&
      ["OWNER", "ADMIN"].includes(selectedRole)
    ) {
      return res.status(403).json({
        success: false,
        message: "Only OWNER can assign OWNER or ADMIN role"
      });
    }

    if (outsideOwnOutlet(req, outletId)) {
      return res.status(403).json({ success: false, message: "You cannot access this outlet" });
    }

    if (outletId) {
      const outlet = await prisma.outlet.findFirst({
        where: { id: outletId, companyId, isActive: true }
      });

      if (!outlet) {
        return res.status(404).json({
          success: false,
          message: "Outlet not found"
        });
      }
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const staff = await prisma.staff.create({
      data: {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        passwordHash,
        role: selectedRole,
        companyId,
        outletId: outletId || null
      },
      select: staffSelect
    });

    return res.status(201).json({ success: true, data: staff });
  } catch (error: any) {
    if (error.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "Staff email already exists"
      });
    }

    console.error("Create staff error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to create staff"
    });
  }
}

export async function getStaff(req: Request, res: Response) {
  try {
    const staff = await prisma.staff.findMany({
      where: { companyId: req.user!.companyId },
      select: staffSelect,
      orderBy: { createdAt: "desc" }
    });

    return res.json({ success: true, data: staff });
  } catch (error) {
    console.error("Get staff error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch staff"
    });
  }
}

export async function getStaffById(req: Request, res: Response) {
  try {
    const staff = await prisma.staff.findFirst({
      where: {
        id: String(req.params.id),
        companyId: req.user!.companyId
      },
      select: staffSelect
    });

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: "Staff not found"
      });
    }

    return res.json({ success: true, data: staff });
  } catch (error) {
    console.error("Get staff error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch staff"
    });
  }
}

export async function updateStaff(req: Request, res: Response) {
  try {
    const { name, email, password, role, outletId } = req.body;
    const companyId = req.user!.companyId;

    const existing = await prisma.staff.findFirst({
      where: { id: String(req.params.id), companyId }
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Staff not found"
      });
    }

    if (
      req.user!.role !== "OWNER" &&
      ["OWNER", "ADMIN"].includes(existing.role)
    ) {
      return res.status(403).json({
        success: false,
        message: "Only OWNER can update OWNER or ADMIN accounts"
      });
    }

    if (
      role &&
      !Object.values(StaffRole).includes(role)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid staff role"
      });
    }

    if (
      req.user!.role !== "OWNER" &&
      role &&
      ["OWNER", "ADMIN"].includes(role)
    ) {
      return res.status(403).json({
        success: false,
        message: "Only OWNER can assign OWNER or ADMIN role"
      });
    }

    if (
      outsideOwnOutlet(req, existing.outletId) ||
      (outletId !== undefined && outsideOwnOutlet(req, outletId))
    ) {
      return res.status(403).json({ success: false, message: "You cannot access this outlet" });
    }

    if (outletId) {
      const outlet = await prisma.outlet.findFirst({
        where: { id: outletId, companyId, isActive: true }
      });

      if (!outlet) {
        return res.status(404).json({
          success: false,
          message: "Outlet not found"
        });
      }
    }

    const data: any = {};

    if (name !== undefined) data.name = name.trim();
    if (email !== undefined) data.email = email.trim().toLowerCase();
    if (role !== undefined) data.role = role;
    if (outletId !== undefined) data.outletId = outletId || null;

    if (password) {
      if (typeof password !== "string" || password.length < 8) {
        return res.status(400).json({
          success: false,
          message: "Password must be at least 8 characters"
        });
      }

      data.passwordHash = await bcrypt.hash(password, 10);
    }

    const updated = await prisma.staff.update({
      where: { id: existing.id },
      data,
      select: staffSelect
    });

    return res.json({ success: true, data: updated });
  } catch (error: any) {
    if (error.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "Staff email already exists"
      });
    }

    console.error("Update staff error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update staff"
    });
  }
}

export async function deactivateStaff(req: Request, res: Response) {
  try {
    const companyId = req.user!.companyId;

    const staff = await prisma.staff.findFirst({
      where: { id: String(req.params.id), companyId }
    });

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: "Staff not found"
      });
    }

    if (staff.id === req.user!.id) {
      return res.status(400).json({
        success: false,
        message: "You cannot deactivate your own account"
      });
    }

    if (
      req.user!.role !== "OWNER" &&
      ["OWNER", "ADMIN"].includes(staff.role)
    ) {
      return res.status(403).json({
        success: false,
        message: "Only OWNER can deactivate OWNER or ADMIN accounts"
      });
    }

    if (outsideOwnOutlet(req, staff.outletId)) {
      return res.status(403).json({ success: false, message: "You cannot access this outlet" });
    }

    const updated = await prisma.staff.update({
      where: { id: staff.id },
      data: { isActive: false },
      select: staffSelect
    });

    return res.json({
      success: true,
      message: "Staff deactivated successfully",
      data: updated
    });
  } catch (error) {
    console.error("Deactivate staff error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to deactivate staff"
    });
  }
}
