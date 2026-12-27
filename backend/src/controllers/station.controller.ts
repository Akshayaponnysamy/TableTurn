import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { outsideOwnOutlet } from "../utils/outlet-scope";

const stationSelect = {
  id: true,
  name: true,
  outletId: true,
  companyId: true,
  isActive: true,
  createdAt: true
};

export async function createStation(req: Request, res: Response) {
  try {
    const { name, outletId } = req.body;
    const companyId = req.user!.companyId;

    if (!name?.trim() || !outletId) {
      return res.status(400).json({
        success: false,
        message: "Station name and outletId are required"
      });
    }

    if (outsideOwnOutlet(req, outletId)) {
      return res.status(403).json({ success: false, message: "You cannot access this outlet" });
    }

    const outlet = await prisma.outlet.findFirst({
      where: { id: outletId, companyId, isActive: true }
    });

    if (!outlet) {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    const station = await prisma.station.create({
      data: {
        name: name.trim(),
        outletId,
        companyId
      },
      select: stationSelect
    });

    return res.status(201).json({ success: true, data: station });
  } catch (error: any) {
    if (error.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "Station name already exists in this outlet"
      });
    }

    console.error("Create station error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to create station"
    });
  }
}

export async function getStations(req: Request, res: Response) {
  try {
    const outletId =
      typeof req.query.outletId === "string" ? req.query.outletId : undefined;

    const stations = await prisma.station.findMany({
      where: {
        companyId: req.user!.companyId,
        ...(outletId ? { outletId } : {})
      },
      select: stationSelect,
      orderBy: { createdAt: "desc" }
    });

    return res.json({ success: true, data: stations });
  } catch (error) {
    console.error("Get stations error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch stations"
    });
  }
}

export async function getStationById(req: Request, res: Response) {
  try {
    const station = await prisma.station.findFirst({
      where: {
        id: String(req.params.id),
        companyId: req.user!.companyId
      },
      select: stationSelect
    });

    if (!station) {
      return res.status(404).json({
        success: false,
        message: "Station not found"
      });
    }

    return res.json({ success: true, data: station });
  } catch (error) {
    console.error("Get station error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch station"
    });
  }
}

export async function updateStation(req: Request, res: Response) {
  try {
    const { name, outletId } = req.body;
    const companyId = req.user!.companyId;

    const existing = await prisma.station.findFirst({
      where: { id: String(req.params.id), companyId }
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Station not found"
      });
    }

    if (
      outsideOwnOutlet(req, existing.outletId) ||
      (outletId !== undefined && outsideOwnOutlet(req, outletId))
    ) {
      return res.status(403).json({ success: false, message: "You cannot access this outlet" });
    }

    if (outletId !== undefined) {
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

    const updated = await prisma.station.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined ? { name: name.trim() } : {}),
        ...(outletId !== undefined ? { outletId } : {})
      },
      select: stationSelect
    });

    return res.json({ success: true, data: updated });
  } catch (error: any) {
    if (error.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "Station name already exists in this outlet"
      });
    }

    console.error("Update station error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update station"
    });
  }
}

export async function deactivateStation(req: Request, res: Response) {
  try {
    const station = await prisma.station.findFirst({
      where: {
        id: String(req.params.id),
        companyId: req.user!.companyId
      }
    });

    if (!station) {
      return res.status(404).json({
        success: false,
        message: "Station not found"
      });
    }

    if (outsideOwnOutlet(req, station.outletId)) {
      return res.status(403).json({ success: false, message: "You cannot access this outlet" });
    }

    const updated = await prisma.station.update({
      where: { id: station.id },
      data: { isActive: false },
      select: stationSelect
    });

    return res.json({
      success: true,
      message: "Station deactivated successfully",
      data: updated
    });
  } catch (error) {
    console.error("Deactivate station error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to deactivate station"
    });
  }
}

