import { Request } from "express";

/** OWNER and ADMIN can access any active outlet within their company. */
export function canAccessAnyOutlet(role: string): boolean {
  return role === "OWNER" || role === "ADMIN";
}

/** Checks whether a staff member is restricted to their assigned outlet. */
export function outsideOwnOutlet(req: Request, outletId: unknown): boolean {
  const user = req.user!;
  return !canAccessAnyOutlet(user.role) && Boolean(user.outletId) && user.outletId !== outletId;
}
