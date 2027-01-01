/* Central API client. Every backend call goes through apiRequest(). */

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "https://tableturn-backend-staging.onrender.com"
).replace(/\/+$/, "");

// Long enough for a sleeping Render instance to wake up.
const TIMEOUT_MS = 70_000;

export type OrderStatus =
  | "PENDING"
  | "ACCEPTED"
  | "PREPARING"
  | "READY"
  | "SERVED"
  | "CANCELLED";

export type ApiOutlet = {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
};

export type ApiStation = {
  id: string;
  name: string;
  outletId: string;
  isActive: boolean;
};

export type ApiMenuItem = {
  id: string;
  name: string;
  category: string | null;
  price: string | number; // Prisma Decimal is serialised as a string
  isActive: boolean;
};

export type ApiInventory = {
  id: string;
  outletId: string;
  menuItemId: string;
  stockCount: number;
  dailyLimit: number | null;
  dailySold: number;
  isAvailable: boolean;
  menuItem: ApiMenuItem;
};

export type ApiOrderItem = {
  id: string;
  menuItemId: string;
  stationId: string | null;
  quantity: number;
  unitPrice: string | number;
  menuItem: ApiMenuItem;
};

export type ApiOrder = {
  id: string;
  outletId: string;
  status: OrderStatus;
  totalAmount: string | number;
  createdAt: string;
  items: ApiOrderItem[];
  customerName?: string | null;
  customerPhone?: string | null;
  paymentMode?: string | null;
  source?: string | null;
  orderType?: string | null;
};

export type ImportStatus = {
  state: string;
  progress: number;
  total: number;
  error: string | null;
  results: { row: number; name: string; status: string; message: string }[];
};

/** status 0 means no response arrived, so the outcome of a write is unknown. */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

type RequestOptions = {
  token?: string;
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
};

export async function apiRequest<T>(
  path: string,
  { token, method = "GET", body }: RequestOptions = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError("Cannot reach the server.", 0);
  }

  const result = await response.json().catch(() => null);

  if (!response.ok || !result) {
    // Only an authenticated request can mean the session has expired.
    if (response.status === 401 && token) onUnauthorized?.();
    throw new ApiError(
      result?.message || `Request failed (${response.status}).`,
      response.status
    );
  }

  return result as T;
}

type Envelope<T> = { success: boolean; data: T };

const id = encodeURIComponent;

async function data<T>(path: string, options: RequestOptions): Promise<T> {
  return (await apiRequest<Envelope<T>>(path, options)).data;
}

export function checkBackendHealth() {
  return apiRequest<{ status: string }>("/api/v1/health");
}

export const getOutlets = (token: string) =>
  data<ApiOutlet[]>("/api/v1/outlets", { token });

export const getStations = (token: string, outletId: string) =>
  data<ApiStation[]>(`/api/v1/stations?outletId=${id(outletId)}`, { token });

export const getInventory = (token: string, outletId: string) =>
  data<ApiInventory[]>(`/api/v1/inventory/outlet/${id(outletId)}`, { token });

export const updateInventory = (
  token: string,
  outletId: string,
  inventoryId: string,
  changes: { isAvailable?: boolean }
) =>
  data<ApiInventory>(
    `/api/v1/inventory/outlet/${id(outletId)}/${id(inventoryId)}`,
    { token, method: "PATCH", body: changes }
  );

export const updateMenuPrice = (token: string, menuItemId: string, price: number) =>
  data<ApiMenuItem>(`/api/v1/menu/${id(menuItemId)}`, {
    token,
    method: "PATCH",
    body: { price },
  });

/** The backend returns at most this many orders per request, newest first. */
export const ORDER_PAGE_SIZE = 200;

export const getOutletOrders = (
  token: string,
  outletId: string,
  range: { from?: string; to?: string } = {}
) => {
  const query = new URLSearchParams(range).toString();
  return data<ApiOrder[]>(
    `/api/v1/orders/outlet/${id(outletId)}${query ? `?${query}` : ""}`,
    { token }
  );
};

export const getKitchenQueue = (token: string, outletId: string, stationId: string) =>
  data<ApiOrder[]>(`/api/v1/orders/kitchen/${id(outletId)}/${id(stationId)}`, { token });

export const createOrder = (
  token: string,
  outletId: string,
  items: { menuItemId: string; quantity: number }[],
  extra: {
    clientRequestId: string;
    customerName: string;
    customerPhone: string;
    paymentMode: string;
    source: string;
    orderType: string;
  }
) =>
  data<ApiOrder>("/api/v1/orders", {
    token,
    method: "POST",
    body: { outletId, items, ...extra },
  });

export const startMenuImport = (token: string, outletId: string, csv: string) =>
  data<{ jobId: string }>("/api/v1/menu/import", {
    token,
    method: "POST",
    body: { outletId, csv },
  });

export const getMenuImport = (token: string, jobId: string) =>
  data<ImportStatus>(`/api/v1/menu/import/${id(jobId)}`, { token });

export const setOrderStatus = (token: string, orderId: string, status: OrderStatus) =>
  data<ApiOrder>(`/api/v1/orders/${id(orderId)}/status`, {
    token,
    method: "PATCH",
    body: { status },
  });

export const cancelOrder = (token: string, orderId: string) =>
  data<ApiOrder>(`/api/v1/orders/${id(orderId)}/cancel`, { token, method: "POST" });

/* Client menu list, per outlet. Separate from the menu that orders are billed from. */
export type ClientMenuPrice = { price: string | number | null; isAvailable: boolean };

export type ClientMenuItem = {
  id: string;
  sourceRow: number;
  clientItemCode: string | null;
  name: string;
  category: string | null;
  gstRate: string | null;
  kitchenLabel: string | null;
  outletPrices: ClientMenuPrice[];
};

export const getClientMenu = (token: string, outletId: string) =>
  data<ClientMenuItem[]>(`/api/v1/client-menu?outletId=${id(outletId)}`, { token });

export const updateClientMenuItem = (
  token: string,
  itemId: string,
  outletId: string,
  changes: { price?: number | null; isAvailable?: boolean }
) =>
  data<ClientMenuPrice>(`/api/v1/client-menu/${id(itemId)}/outlets/${id(outletId)}`, {
    token,
    method: "PATCH",
    body: changes,
  });

/* Pongal advance booking. Money fields are Prisma Decimals, sent as strings. */
export type PongalSettings = {
  collectionDates: string[];
  bookingOpenDate: string;
  bookingCloseDate: string;
  slots: string[];
  outletIds: string[];
  thaliPrice: string | number | null;
  advancePercent: number | null;
  slotLimit: number | null;
  dailyLimit: number | null;
  onlineBookingEnabled: boolean;
  unpaidExpiryMinutes: number | null;
};

export type PongalBooking = {
  id: string;
  outletId: string;
  token: string;
  customerName: string;
  phone: string;
  quantity: number;
  collectionDate: string;
  slot: string;
  unitPrice: string | number;
  totalAmount: string | number;
  advanceAmount: string | number;
  advancePaidAt: string | null;
  balancePaidAt: string | null;
  status: "BOOKED" | "COLLECTED" | "CANCELLED" | "EXPIRED";
  source: string;
  createdAt: string;
  outlet: { name: string };
};

export type PongalSummary = {
  bookings: number;
  thalis: number;
  money: {
    totalSales: string | number;
    advanceReceived: string | number;
    pendingBalance: string | number;
  } | null;
  slots: { date: string; slot: string; bookings: number; thalis: number }[];
};

export type PongalAvailability = {
  date: string;
  closedReason: string | null;
  dayRemaining: number;
  slots: { slot: string; booked: number; remaining: number }[];
};

const outletQuery = (outletId?: string) => (outletId ? `?outletId=${id(outletId)}` : "");

export const getPongalSettings = (token: string) =>
  data<PongalSettings>("/api/v1/pongal/settings", { token });

export const savePongalSettings = (token: string, changes: Partial<PongalSettings>) =>
  data<PongalSettings>("/api/v1/pongal/settings", { token, method: "PATCH", body: changes });

export const getPongalAvailability = (token: string, outletId: string, date: string) =>
  data<PongalAvailability>(
    `/api/v1/pongal/availability?outletId=${id(outletId)}&date=${id(date)}`,
    { token }
  );

export const getPongalSummary = (token: string, outletId?: string) =>
  data<PongalSummary>(`/api/v1/pongal/summary${outletQuery(outletId)}`, { token });

export const getPongalBookings = (token: string, outletId?: string) =>
  data<PongalBooking[]>(`/api/v1/pongal/bookings${outletQuery(outletId)}`, { token });

export const addPongalBooking = (
  token: string,
  booking: {
    outletId: string;
    customerName: string;
    phone: string;
    quantity: number;
    date: string;
    slot: string;
    clientRequestId: string;
  }
) => data<PongalBooking>("/api/v1/pongal/bookings", { token, method: "POST", body: booking });

export const payPongalBooking = (token: string, bookingId: string, type: "advance" | "balance") =>
  data<PongalBooking>(`/api/v1/pongal/bookings/${id(bookingId)}/payment`, {
    token,
    method: "PATCH",
    body: { type },
  });

export const collectPongalBooking = (token: string, bookingId: string) =>
  data<PongalBooking>(`/api/v1/pongal/bookings/${id(bookingId)}/collected`, {
    token,
    method: "POST",
  });

export const cancelPongalBooking = (token: string, bookingId: string) =>
  data<PongalBooking>(`/api/v1/pongal/bookings/${id(bookingId)}/cancel`, {
    token,
    method: "POST",
  });
