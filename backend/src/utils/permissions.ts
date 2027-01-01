
import { StaffRole } from "../generated/prisma/client";

export const rolePermissions: Record<StaffRole, string[]> = {
  OWNER: ["*"],

  ADMIN: [
    "outlet:read", "outlet:create", "outlet:update",
    "staff:read", "staff:create", "staff:update",
    "station:read", "station:create", "station:update",
    "menu:read", "menu:create", "menu:update", "inventory:update",
    "order:create", "order:read", "order:update", "inventory:update", "order:refund", "inventory:update",
    "booking:read", "booking:create", "booking:pay", "booking:cancel", "booking:report", "booking:settings"
  ],

  MANAGER: [
    "outlet:read", "staff:read", "staff:create",
    "station:read", "station:create", "station:update",
    "menu:read", "menu:create", "menu:update", "inventory:update",
    "order:create", "order:read", "order:update", "inventory:update",
    "booking:read", "booking:create", "booking:pay", "booking:cancel", "booking:report"
  ],

  CAPTAIN: [
    "outlet:read", "station:read",
    "menu:read", "order:create", "order:read",
    "booking:read", "booking:create", "booking:report"
  ],

  KITCHEN: [
    "station:read", "menu:read", "order:read", "order:update",
    "booking:report"
  ],

  CASHIER: [
    "outlet:read", "menu:read",
    "order:read", "order:create", "order:refund",
    "booking:read", "booking:create", "booking:pay", "booking:report"
  ]
};

export function hasPermission(role: StaffRole, permission: string): boolean {
  const permissions = rolePermissions[role];
  return permissions?.includes("*") || permissions?.includes(permission) || false;
}


