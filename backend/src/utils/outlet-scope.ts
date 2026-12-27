import { Request } from "express";

/** True when a non-owner who belongs to one outlet targets a different one. */
export function outsideOwnOutlet(req: Request, outletId: unknown): boolean {
  const user = req.user!;
  return user.role !== "OWNER" && Boolean(user.outletId) && user.outletId !== outletId;
}
