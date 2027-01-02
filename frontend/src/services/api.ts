import type { CheckoutProof, CheckoutStart, PaymentResult } from "./razorpay";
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
  gstAmount?: string | number;
  paymentStatus?: "UNPAID" | "PAID";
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
  method?: "GET" | "POST" | "PUT" | "PATCH";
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
  changes: { stockCount?: number; dailyLimit?: number | null; isAvailable?: boolean; assignedStationId?: string | null }
) =>
  data<ApiInventory>(
    `/api/v1/inventory/outlet/${id(outletId)}/${id(inventoryId)}`,
    { token, method: "PATCH", body: changes }
  );

export const assignMenuToOutlet = (
  token: string,
  input: {
    outletId: string;
    menuItemId: string;
    stockCount: number;
    dailyLimit?: number | null;
    assignedStationId?: string | null;
  }
) =>
  data<ApiInventory>("/api/v1/inventory/assign", {
    token,
    method: "POST",
    body: input,
  });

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
  items: { clientMenuItemId: string; quantity: number }[],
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
export type ClientMenuPrice = {
  price: string | number | null;
  isAvailable: boolean;
};

export type ClientMenuItem = {
  id: string;
  sourceRow: number;
  clientItemCode: string | null;
  name: string;
  category: string | null;
  gstRate: string | null;
  kitchenLabel: string | null;
  timing: string | null;
  comboItems: string | null;
  dailyLimitText: string | null;
  sourceActiveStatus: string | null;
  isActive: boolean;
  operationalMenuItemId: string | null;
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

/* Pongal admin API */

export type PongalAdminEvent = {
  id: string;
  companyId: string;
  name: string;
  slug: string;
  eventDate: string;
  bookingOpenDate: string;
  bookingCloseDate: string;
  dailyLimit?: number | null;
  isActive: boolean;
};

export type PongalAdminOutlet = {
  id: string;
  name: string;
  code: string;
  pongalOutletItems: {
    price: string | number | null;
    isAvailable: boolean;
    menuItem: {
      id: string;
      name: string;
      isActive: boolean;
    };
  }[];
  pongalSlots: {
    id: string;
    startsAt: string;
    endsAt: string;
    capacity: number;
    reservedQuantity: number;
    isActive: boolean;
  }[];
};

export type PongalAdminOverview = {
  event: PongalAdminEvent;
  events: PongalAdminEvent[];
  menuItems: PongalAdminMenuItem[];
  outlets: PongalAdminOutlet[];
};

export type PongalAdminBooking = {
  payments?: { purpose: string; status: string; needsRefund: boolean }[];
  id: string;
  eventId: string;
  companyId: string;
  outletId: string;
  slotId: string;
  reference: string;
  customerName: string;
  customerPhone: string;
  status: "PENDING_PAYMENT" | "CONFIRMED" | "CANCELLED" | "EXPIRED" | "COMPLETED";
  kitchenStatus: "NOT_QUEUED" | "QUEUED" | "PREPARING" | "READY" | "COLLECTED" | "CANCELLED";
  advancePaymentStatus: "PENDING" | "PAID" | "FAILED" | "REFUNDED";
  balancePaymentStatus: "PENDING" | "PAID" | "FAILED" | "REFUNDED";
  totalAmount: string | number;
  advanceAmount: string | number;
  balanceAmount: string | number;
  reservationExpiresAt: string | null;
  createdAt: string;
  outlet: {
    id: string;
    name: string;
    code: string;
  };
  slot: {
    id: string;
    startsAt: string;
    endsAt: string;
  };
  items: {
    id: string;
    itemName: string;
    quantity: number;
    unitPrice: string | number;
    lineTotal: string | number;
  }[];
};

export type PongalAdminKitchenReportRow = {
  outletId: string;
  outletName: string;
  slotId: string;
  startsAt: string;
  endsAt: string;
  bookingCount: number;
  thaliQuantity: number;
};

export type PongalKitchenStatus =
  | "QUEUED"
  | "PREPARING"
  | "READY"
  | "COLLECTED";

export type PongalAdminBookingMutation = Omit<PongalAdminBooking, "outlet" | "slot" | "items">;

const pongalAdminQuery = (values: {
  outletId?: string;
  eventId?: string;
}) => {
  const params = new URLSearchParams();

  if (values.outletId) params.set("outletId", values.outletId);
  if (values.eventId) params.set("eventId", values.eventId);

  const query = params.toString();
  return query ? `?${query}` : "";
};

export const getPongalAdminOverview = (
  token: string,
  eventId?: string
) =>
  data<PongalAdminOverview>(
    `/api/v1/pongal/admin/overview${pongalAdminQuery({ eventId })}`,
    { token }
  );

export const getPongalAdminBookings = (
  token: string,
  outletId?: string,
  eventId?: string
) =>
  data<PongalAdminBooking[]>(
    `/api/v1/pongal/admin/bookings${pongalAdminQuery({ outletId, eventId })}`,
    { token }
  );

export const getPongalAdminKitchenReport = (
  token: string,
  outletId?: string,
  eventId?: string
) =>
  data<PongalAdminKitchenReportRow[]>(
    `/api/v1/pongal/admin/kitchen-report${pongalAdminQuery({ outletId, eventId })}`,
    { token }
  );

export const markPongalAdvancePaid = (token: string, bookingId: string) =>
  data<PongalAdminBookingMutation>(
    `/api/v1/pongal/admin/bookings/${id(bookingId)}/advance-payment`,
    { token, method: "PATCH" }
  );

export const markPongalBalancePaid = (token: string, bookingId: string) =>
  data<PongalAdminBookingMutation>(
    `/api/v1/pongal/admin/bookings/${id(bookingId)}/balance-payment`,
    { token, method: "PATCH" }
  );

export const updatePongalKitchenStatus = (
  token: string,
  bookingId: string,
  status: PongalKitchenStatus
) =>
  data<PongalAdminBookingMutation>(
    `/api/v1/pongal/admin/bookings/${id(bookingId)}/kitchen-status`,
    { token, method: "PATCH", body: { status } }
  );


/* Pongal configuration API */

export type PongalEventConfigInput = Partial<
  Pick<PongalAdminEvent, "name" | "eventDate" | "bookingOpenDate" | "bookingCloseDate">
> & { dailyLimit?: string | number | null };

export type PongalMenuItemCreateInput = {
  name: string;
  description?: string | null;
  category?: string | null;
  sortOrder?: number;
};

export type PongalMenuItemUpdateInput = Partial<
  PongalMenuItemCreateInput & { isActive: boolean }
>;

export type PongalAdminMenuItem = {
  id: string;
  eventId: string;
  companyId: string;
  name: string;
  description: string | null;
  category: string | null;
  sortOrder: number;
  isActive: boolean;
};

export type PongalOutletMenuItemConfigInput = {
  price?: number | string | null;
  isAvailable?: boolean;
};

export type PongalAdminSlot = {
  id: string;
  eventId: string;
  companyId: string;
  outletId: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  reservedQuantity: number;
  isActive: boolean;
};

export type PongalSlotCreateInput = {
  startsAt: string;
  endsAt: string;
  capacity: number;
  isActive?: boolean;
};

export type PongalSlotUpdateInput = Partial<PongalSlotCreateInput>;

export type PongalEventCreateInput = {
  name: string;
  slug: string;
  eventDate: string;
  bookingOpenDate: string;
  bookingCloseDate: string;
};

export const createPongalAdminEvent = (
  token: string,
  input: PongalEventCreateInput
) =>
  data<PongalAdminEvent>("/api/v1/pongal/admin/events", {
    token,
    method: "POST",
    body: input
  });

export const updatePongalEventConfig = (
  token: string,
  changes: PongalEventConfigInput,
  eventId?: string
) =>
  data<PongalAdminEvent>(`/api/v1/pongal/admin/event${pongalAdminQuery({ eventId })}`, {
    token,
    method: "PATCH",
    body: changes
  });

export const createPongalAdminMenuItem = (
  token: string,
  input: PongalMenuItemCreateInput,
  eventId?: string
) =>
  data<PongalAdminMenuItem>(`/api/v1/pongal/admin/menu-items${pongalAdminQuery({ eventId })}`, {
    token,
    method: "POST",
    body: input
  });

export const updatePongalAdminMenuItem = (
  token: string,
  menuItemId: string,
  changes: PongalMenuItemUpdateInput,
  eventId?: string
) =>
  data<PongalAdminMenuItem>(
    `/api/v1/pongal/admin/menu-items/${id(menuItemId)}${pongalAdminQuery({ eventId })}`,
    {
      token,
      method: "PATCH",
      body: changes
    }
  );

export const configurePongalOutletMenuItem = (
  token: string,
  outletId: string,
  menuItemId: string,
  changes: PongalOutletMenuItemConfigInput,
  eventId?: string
) =>
  data<PongalAdminOutlet["pongalOutletItems"][number]>(
    `/api/v1/pongal/admin/outlets/${id(outletId)}/menu-items/${id(menuItemId)}${pongalAdminQuery({ eventId })}`,
    {
      token,
      method: "PUT",
      body: changes
    }
  );

export const createPongalAdminSlot = (
  token: string,
  outletId: string,
  input: PongalSlotCreateInput,
  eventId?: string
) =>
  data<PongalAdminSlot>(
    `/api/v1/pongal/admin/outlets/${id(outletId)}/slots${pongalAdminQuery({ eventId })}`,
    {
      token,
      method: "POST",
      body: input
    }
  );

export const updatePongalAdminSlot = (
  token: string,
  slotId: string,
  changes: PongalSlotUpdateInput,
  eventId?: string
) =>
  data<PongalAdminSlot>(`/api/v1/pongal/admin/slots/${id(slotId)}${pongalAdminQuery({ eventId })}`, {
    token,
    method: "PATCH",
    body: changes
  });

/* Online payments (Razorpay). */

export const getPaymentConfig = (token: string) =>
  data<{ enabled: boolean; keyId: string | null }>("/api/v1/payments/config", { token });

export const startOrderPayment = (token: string, orderId: string) =>
  data<CheckoutStart>(`/api/v1/payments/orders/${id(orderId)}`, { token, method: "POST" });

export const startCounterBookingPayment = (token: string, bookingId: string, purpose: "advance" | "balance") =>
  data<CheckoutStart>(`/api/v1/payments/pongal/${id(bookingId)}`, { token, method: "POST", body: { purpose } });

export const verifyPayment = (token: string, proof: CheckoutProof) =>
  data<PaymentResult>("/api/v1/payments/verify", { token, method: "POST", body: proof });

export const cancelPongalBooking = (token: string, bookingId: string) =>
  data<unknown>(`/api/v1/pongal/admin/bookings/${id(bookingId)}/cancel`, { token, method: "POST" });
