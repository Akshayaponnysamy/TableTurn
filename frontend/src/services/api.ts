
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "https://tableturn-backend-staging.onrender.com"
).replace(/\/+$/, "");

/* =====================================================
   TYPES
===================================================== */

export type ClientMenuPrice = {
  id: string;
  price: string | number | null;
  isAvailable: boolean;
  updatedAt: string;
};

export type ClientMenuItemRecord = {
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

export type ClientMenuResponse = {
  success: boolean;
  outlet: {
    id: string;
    name: string;
    code: string;
  };
  count: number;
  data: ClientMenuItemRecord[];
};

export type OutletRecord = {
  id: string;
  name: string;
  code: string;
  companyId: string;
  isActive: boolean;
};

export type UpdateClientMenuResponse = {
  success: boolean;
  message: string;
  data: ClientMenuPrice;
};

/* =====================================================
   COMMON API REQUEST
===================================================== */

async function apiRequest<T>(
  path: string,
  token: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
      Authorization: `Bearer ${token}`,
    },
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      result.message || `Request failed with status ${response.status}`
    );
  }

  return result as T;
}

/* =====================================================
   BACKEND HEALTH CHECK
===================================================== */

export async function checkBackendHealth() {
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/health`);

    if (!response.ok) {
      throw new Error(`Backend returned ${response.status}`);
    }

    const data = await response.json();

    console.log("Backend connected successfully:", data);

    return data;
  } catch (error) {
    console.error("Backend connection failed:", error);
    throw error;
  }
}

/* =====================================================
   FETCH OUTLETS
===================================================== */

export async function fetchOutlets(
  token: string
): Promise<{ success: boolean; data: OutletRecord[] }> {
  return apiRequest("/api/v1/outlets", token);
}

/* =====================================================
   FETCH CLIENT MENU FOR AN OUTLET
===================================================== */

export async function fetchClientMenu(
  token: string,
  outletId: string
): Promise<ClientMenuResponse> {
  return apiRequest(
    `/api/v1/client-menu?outletId=${encodeURIComponent(outletId)}`,
    token
  );
}

/* =====================================================
   UPDATE CLIENT MENU PRICE AND AVAILABILITY
===================================================== */

export async function updateClientMenuItem(
  token: string,
  itemId: string,
  outletId: string,
  updates: {
    price?: number | null;
    isAvailable?: boolean;
  }
): Promise<UpdateClientMenuResponse> {
  return apiRequest(
    `/api/v1/client-menu/${encodeURIComponent(itemId)}/outlets/${encodeURIComponent(outletId)}`,
    token,
    {
      method: "PATCH",
      body: JSON.stringify(updates),
    }
  );
}

/* =====================================================
   CREATE ORDER
===================================================== */

export type CreateOrderResponse = {
  success: boolean;
  message: string;
  data: {
    id: string;
    outletId: string;
    status: string;
    totalAmount: string | number;
    createdAt: string;
    items: {
      id: string;
      menuItemId: string;
      outletMenuItemId: string;
      stationId: string | null;
      quantity: number;
      unitPrice: string | number;
    }[];
  };
};

export async function createOrder(
  token: string,
  payload: {
    outletId: string;
    items: {
      clientMenuItemId: string;
      quantity: number;
    }[];
  }
): Promise<CreateOrderResponse> {
  return apiRequest<CreateOrderResponse>(
    "/api/v1/orders",
    token,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}