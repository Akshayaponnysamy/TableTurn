import { menuItems as localMenu } from "./menuData";
import type { ApiInventory, ApiOrder, OrderStatus } from "./services/api";

/* Maps backend records to the shapes the existing screens already use. */

export type MenuItem = {
  code: string;
  name: string;
  category: string;
  price: number | null;
  gst: string;
  active: string;
  image: string;
  menuItemId: string;
  inventoryId: string;
  stockCount: number;
  dailyLimit: number | null;
  dailySold: number;
};

export type CartLine = {
  menuItemId: string;
  name: string;
  price: number;
  gst: number;
  quantity: number;
};

export type OrderSource = "Counter" | "Captain" | "Table QR" | "Order Desk";
export type OrderType = "Dine In" | "Takeaway" | "Parcel";

/** Orders placed before the server stored these keep them on the till only. */
export type OrderDetails = {
  customer: string;
  phone: string;
  payment: string;
  source: OrderSource;
  channel: OrderType;
};

export type Order = {
  id: string;
  token: string;
  branchId: string;
  branchName: string;
  customer: string;
  phone: string;
  items: CartLine[];
  subtotal: number;
  gstAmount: number;
  total: number;
  payment: string;
  status: OrderStatus;
  paidOnline: boolean;
  channel: OrderType | "—";
  source: OrderSource | "—";
  createdAt: string;
};

const DETAILS_KEY = "tableturn_order_details";

export function readOrderDetails(): Record<string, OrderDetails> {
  try {
    return JSON.parse(localStorage.getItem(DETAILS_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

/* The backend business day runs from 06:00 IST to 05:59 IST. */
const DAY_SHIFT_MS = (5.5 - 6) * 60 * 60 * 1000;

export function businessDay(date: Date | string = new Date()): string {
  return new Date(new Date(date).getTime() + DAY_SHIFT_MS).toISOString().slice(0, 10);
}

export function businessDayStart(): Date {
  return new Date(`${businessDay()}T06:00:00+05:30`);
}

/* The backend has no GST, image or item code, so match menuData by name. */
const key = (name: string) => name.trim().toLowerCase();

function localItem(name: string, price: number) {
  const matches = localMenu.filter((item) => key(item.name) === key(name));
  return matches.find((item) => item.price === price) ?? matches[0];
}

function gstPercent(value: string | undefined): number {
  const parsed = Number(String(value ?? "").replace("%", "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

export function toMenuItem(row: ApiInventory): MenuItem {
  const price = Number(row.menuItem.price);
  const local = localItem(row.menuItem.name, price);

  return {
    code: local?.code ?? row.menuItemId.slice(-6).toUpperCase(),
    name: row.menuItem.name,
    category: row.menuItem.category || "Other",
    price,
    gst: local?.gst ?? "",
    active: row.isAvailable ? "Y" : "N",
    image: local?.image ?? "",
    menuItemId: row.menuItemId,
    inventoryId: row.id,
    stockCount: row.stockCount,
    dailyLimit: row.dailyLimit,
    dailySold: row.dailySold,
  };
}

/** Units that can still be sold, as of the last refresh. */
export function remaining(item: MenuItem): number {
  return item.dailyLimit === null
    ? item.stockCount
    : Math.min(item.stockCount, Math.max(0, item.dailyLimit - item.dailySold));
}

/**
 * @param orders one outlet's orders, newest first
 * @param capped true when older history was cut off by the server
 */
export function toOrders(
  orders: ApiOrder[],
  branchName: string,
  capped: boolean
): Order[] {
  const details = readOrderDetails();
  const counts: Record<string, number> = {};
  const tokens: Record<string, string> = {};

  // Daily token = position of the order within its business day.
  const oldestDay = orders.length
    ? businessDay(orders[orders.length - 1].createdAt)
    : "";

  for (let index = orders.length - 1; index >= 0; index--) {
    const order = orders[index];
    const day = businessDay(order.createdAt);
    counts[day] = (counts[day] ?? 0) + 1;

    // A partly loaded day cannot be numbered reliably.
    tokens[order.id] =
      capped && day === oldestDay && day !== businessDay()
        ? order.id.slice(-4).toUpperCase()
        : String(counts[day]).padStart(3, "0");
  }

  return orders.map((order) => {
    const items: CartLine[] = order.items.map((item) => ({
      menuItemId: item.menuItemId,
      name: item.menuItem.name,
      price: Number(item.unitPrice),
      gst: gstPercent(localItem(item.menuItem.name, Number(item.unitPrice))?.gst),
      quantity: item.quantity,
    }));

    const subtotal = Number(order.totalAmount);
    // The server's figure wins; orders from before it stored GST are worked out here.
    const gstAmount = Number(order.gstAmount) > 0
      ? Number(order.gstAmount)
      : items.reduce((sum, item) => sum + (item.price * item.quantity * item.gst) / 100, 0);
    const extra = details[order.id];

    return {
      id: order.id,
      token: tokens[order.id],
      branchId: order.outletId,
      branchName,
      customer: order.customerName ?? extra?.customer ?? "—",
      phone: order.customerPhone ?? extra?.phone ?? "",
      payment: order.paymentMode ?? extra?.payment ?? "—",
      paidOnline: order.paymentStatus === "PAID",
      source: (order.source as OrderSource) ?? extra?.source ?? "—",
      channel: (order.orderType as OrderType) ?? extra?.channel ?? "—",
      items,
      subtotal,
      gstAmount,
      total: subtotal + gstAmount,
      status: order.status,
      createdAt: order.createdAt,
    };
  });
}
