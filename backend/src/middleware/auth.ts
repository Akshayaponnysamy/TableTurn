import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma";

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error("JWT_SECRET missing");

    const token = header.slice(7);
    const decoded = jwt.verify(token, secret);

    if (typeof decoded === "string" || !decoded.sub || !decoded.companyId) {
      return res.status(401).json({ success: false, message: "Invalid token" });
    }

    const staff = await prisma.staff.findFirst({
      where: {
        id: decoded.sub,
        companyId: decoded.companyId,
        isActive: true
      },
      select: {
        id: true, name: true, email: true,
        role: true, companyId: true, outletId: true
      }
    });

    if (!staff) {
      return res.status(401).json({ success: false, message: "Invalid staff account" });
    }

    req.user = staff;
    next();
  } catch {
    return res.status(401).json({ success: false, message: "Invalid or expired token" });
  }
}
