import { apiRequest } from "./api";
import type { CheckoutProof, CheckoutStart, PaymentResult } from "./razorpay";

export type PongalEvent = {
  id: string;
  name: string;
  slug: string;
  eventDate: string;
  bookingOpenDate: string;
  bookingCloseDate: string;
  bookingOpen: boolean;
};

export type PongalOutlet = {
  id: string;
  name: string;
  code: string;
};

export type PongalMenuItem = {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  price: string | number;
};

export type PongalSlot = {
  id: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  reservedQuantity: number;
  availableQuantity: number;
};

export type PongalBookingItem = {
  id: string;
  menuItemId: string;
  itemName: string;
  quantity: number;
  unitPrice: string | number;
  lineTotal: string | number;
};

export type PongalBooking = {
  id: string;
  reference: string;
  status: "PENDING_PAYMENT" | "CONFIRMED" | "CANCELLED" | "EXPIRED" | "COMPLETED";
  advancePaymentStatus: "PENDING" | "PAID" | "FAILED" | "REFUNDED";
  balancePaymentStatus?: "PENDING" | "PAID" | "FAILED" | "REFUNDED";
  totalAmount: string | number;
  advanceAmount: string | number;
  balanceAmount: string | number;
  reservationExpiresAt: string | null;
  outlet: {
    name: string;
    code: string;
  };
  slot: {
    startsAt: string;
    endsAt: string;
  };
  items: PongalBookingItem[];
};

type Envelope<T> = {
  success: boolean;
  data: T;
};

const path = (slug: string) =>
  `/api/v1/public/pongal/${encodeURIComponent(slug)}`;

export async function getPongalEvent(slug: string) {
  return (await apiRequest<Envelope<PongalEvent>>(path(slug))).data;
}

export async function getPongalOutlets(slug: string) {
  return (await apiRequest<Envelope<PongalOutlet[]>>(
    `${path(slug)}/outlets`
  )).data;
}

export async function getPongalMenu(slug: string, outletId: string) {
  return (await apiRequest<Envelope<PongalMenuItem[]>>(
    `${path(slug)}/outlets/${encodeURIComponent(outletId)}/menu`
  )).data;
}

export async function getPongalSlots(slug: string, outletId: string) {
  return (await apiRequest<Envelope<PongalSlot[]>>(
    `${path(slug)}/outlets/${encodeURIComponent(outletId)}/slots`
  )).data;
}

export async function createPongalBooking(
  slug: string,
  input: {
    outletId: string;
    slotId: string;
    clientRequestId: string;
    customerName: string;
    customerPhone: string;
    items: { menuItemId: string; quantity: number }[];
  }
) {
  const response = await apiRequest<{
    success: boolean;
    reused: boolean;
    message: string;
    data: PongalBooking;
  }>(`${path(slug)}/bookings`, {
    method: "POST",
    body: input,
  });

  return response;
}

/* Online payment. The clientRequestId from this browser proves the booking is the customer's. */

const post = async <T,>(url: string, body: unknown) =>
  (await apiRequest<Envelope<T>>(url, { method: "POST", body })).data;

export const getPongalPaymentConfig = async (slug: string) =>
  (await apiRequest<Envelope<{ enabled: boolean }>>(`${path(slug)}/payment-config`)).data;

const bookingPath = (slug: string, bookingId: string) =>
  `${path(slug)}/bookings/${encodeURIComponent(bookingId)}`;

export const getBookingStatus = (slug: string, bookingId: string, clientRequestId: string) =>
  post<PongalBooking>(`${bookingPath(slug, bookingId)}/status`, { clientRequestId });

export const startBookingPayment = (
  slug: string,
  bookingId: string,
  clientRequestId: string,
  purpose: "advance" | "balance"
) => post<CheckoutStart>(`${bookingPath(slug, bookingId)}/payment`, { clientRequestId, purpose });

export const verifyBookingPayment = (
  slug: string,
  bookingId: string,
  clientRequestId: string,
  proof: CheckoutProof
) => post<PaymentResult>(`${bookingPath(slug, bookingId)}/payment/verify`, { clientRequestId, ...proof });
