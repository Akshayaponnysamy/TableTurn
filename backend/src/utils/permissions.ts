import { StaffRole } from "../generated/prisma/client";

export const rolePermissions: Record<StaffRole, string[]> = {
  OWNER: ["*"],

  ADMIN: [
    "outlet:read", "outlet:create", "outlet:update",
    "staff:read", "staff:create", "staff:update",
    "station:read", "station:create", "station:update",
    "menu:read", "menu:create", "menu:update",
    "inventory:update",
    "order:create", "order:read", "order:update", "order:refund",
    "pongal:read",
    "pongal:configure",
    "pongal:update",
    "pongal:payment:update",
    "pongal:kitchen:update"
  ],

  MANAGER: [
    "outlet:read", "staff:read", "staff:create",
    "station:read", "station:create", "station:update",
    "menu:read", "menu:create", "menu:update",
    "inventory:update",
    "order:create", "order:read", "order:update",
    "pongal:read",
    "pongal:configure",
    "pongal:update",
    "pongal:payment:update",
    "pongal:kitchen:update"
  ],

  CAPTAIN: [
    "outlet:read", "station:read",
    "menu:read", "order:create", "order:read"
  ],

  KITCHEN: [
    "station:read", "menu:read", "order:read", "order:update",
    "pongal:read",
    "pongal:kitchen:update"
  ],

  CASHIER: [
    "outlet:read", "menu:read",
    "order:read", "order:create", "order:refund",
    "pongal:read",
    "pongal:payment:update"
  ]
};

export function hasPermission(role: StaffRole, permission: string): boolean {
  const permissions = rolePermissions[role];
  return permissions?.includes("*") || permissions?.includes(permission) || false;
}
