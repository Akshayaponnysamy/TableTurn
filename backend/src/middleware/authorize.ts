import { Request, Response, NextFunction } from "express";
import { StaffRole } from "../generated/prisma/client";
import { hasPermission } from "../utils/permissions";

export function authorize(permission: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }

    if (!hasPermission(req.user.role as StaffRole, permission)) {
      return res.status(403).json({ success: false, message: "Permission denied" });
    }

    next();
  };
}
