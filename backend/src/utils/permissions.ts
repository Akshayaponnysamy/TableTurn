
import { StaffRole } from "../generated/prisma/client";

export const rolePermissions: Record<StaffRole, string[]> = {
  OWNER: ["*"],

  ADMIN: [
    "outlet:read", "outlet:create", "outlet:update",
    "staff:read", "staff:create", "staff:update",
    "station:read", "station:create", "station:update",
    "menu:read", "menu:create", "menu:update", "inventory:update",
    "order:create", "order:read", "order:update", "inventory:update", "order:refund", "inventory:update"
  ],

  MANAGER: [
    "outlet:read", "staff:read", "staff:create",
    "station:read", "station:create", "station:update",
    "menu:read", "menu:create", "menu:update", "inventory:update",
    "order:create", "order:read", "order:update", "inventory:update"
  ],

  CAPTAIN: [
    "outlet:read", "station:read",
    "menu:read", "order:create", "order:read"
  ],

  KITCHEN: [
    "station:read", "order:read", "order:update"
  ],

  CASHIER: [
    "outlet:read", "menu:read",
    "order:read", "order:create", "order:refund"
  ]
};

export function hasPermission(role: StaffRole, permission: string): boolean {
  const permissions = rolePermissions[role];
  return permissions?.includes("*") || permissions?.includes(permission) || false;
}


