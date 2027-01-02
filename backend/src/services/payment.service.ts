import { Prisma, PaymentPurpose } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";
import { GatewayPayment, paymentGateway } from "./razorpay.gateway";

export class PaymentError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "PaymentError";
  }
}

export function requireGateway() {
  const gateway = paymentGateway();
  if (!gateway) throw new PaymentError("Online payment is not set up on this server", 503);
  return gateway;
}

export function paymentConfig() {
  const gateway = paymentGateway();
  return { enabled: Boolean(gateway), keyId: gateway?.keyId ?? null };
}

const paise = (amount: Prisma.Decimal) => amount.mul(100).toDecimalPlaces(0).toNumber();

interface Target {
  companyId: string;
  outletId: string;
  purpose: PaymentPurpose;
  orderId?: string;
  pongalBookingId?: string;
  amountPaise: number;
  reference: string;
}

// Two clicks at the same moment must share one Razorpay order.
const starting = new Map<string, Promise<unknown>>();

function startPayment(target: Target) {
  const key = `${target.purpose}:${target.orderId ?? target.pongalBookingId}`;
  const result = (starting.get(key) ?? Promise.resolve()).then(() => createOrReuse(target));
  const tail = result.catch(() => {}).then(() => {
    if (starting.get(key) === tail) starting.delete(key);
  });
  starting.set(key, tail);
  return result;
}

async function createOrReuse(target: Target) {
  const gateway = requireGateway();
  const { reference, ...data } = target;
  if (data.amountPaise < 100) throw new PaymentError("Amount is too small to pay online", 409);

  // A failed or abandoned attempt can be retried on the same Razorpay order.
  let payment = await prisma.payment.findFirst({
    where: {
      companyId: data.companyId,
      purpose: data.purpose,
      orderId: data.orderId ?? null,
      pongalBookingId: data.pongalBookingId ?? null,
      amountPaise: data.amountPaise,
      status: { in: ["CREATED", "FAILED"] }
    },
    orderBy: { createdAt: "desc" }
  });

  if (!payment) {
    let created: { id: string };
    try {
      created = await gateway.createOrder(data.amountPaise, reference.slice(0, 40), {
        purpose: data.purpose,
        reference
      });
    } catch {
      throw new PaymentError("Razorpay could not start the payment. Try again.", 502);
    }
    payment = await prisma.payment.create({ data: { ...data, razorpayOrderId: created.id } });
  }

  return {
    keyId: gateway.keyId,
    razorpayOrderId: payment.razorpayOrderId,
    amountPaise: payment.amountPaise,
    currency: "INR",
    purpose: payment.purpose
  };
}

export async function startOrderPayment(companyId: string, orderId: string) {
  const order = await prisma.order.findFirst({ where: { id: orderId, outlet: { companyId } } });
  if (!order) throw new PaymentError("Order not found", 404);
  if (order.status === "CANCELLED") throw new PaymentError("This order is cancelled", 409);
  if (order.paymentStatus === "PAID") throw new PaymentError("This order is already paid", 409);

  return startPayment({
    companyId,
    outletId: order.outletId,
    purpose: "ORDER",
    orderId: order.id,
    amountPaise: paise(order.totalAmount.add(order.gstAmount)),
    reference: order.id
  });
}

export async function startBookingPayment(
  companyId: string,
  bookingId: string,
  purpose: "PONGAL_ADVANCE" | "PONGAL_BALANCE"
) {
  const booking = await prisma.pongalBooking.findFirst({ where: { id: bookingId, companyId } });
  if (!booking) throw new PaymentError("Booking not found", 404);

  if (purpose === "PONGAL_ADVANCE") {
    if (booking.advancePaymentStatus === "PAID") throw new PaymentError("Advance is already paid", 409);
    if (booking.status !== "PENDING_PAYMENT") throw new PaymentError("This booking cannot be paid", 409);
    if (booking.reservationExpiresAt && booking.reservationExpiresAt <= new Date()) {
      throw new PaymentError("The reservation has expired. Please book again.", 409);
    }
  } else {
    if (booking.status !== "CONFIRMED" || booking.advancePaymentStatus !== "PAID") {
      throw new PaymentError("The balance can be paid only after the advance", 409);
    }
    if (booking.balancePaymentStatus === "PAID") throw new PaymentError("Balance is already paid", 409);
  }

  return startPayment({
    companyId,
    outletId: booking.outletId,
    purpose,
    pongalBookingId: booking.id,
    amountPaise: paise(purpose === "PONGAL_ADVANCE" ? booking.advanceAmount : booking.balanceAmount),
    reference: booking.reference
  });
}

const tillMode = (method?: string) => (method === "upi" ? "UPI" : method === "card" ? "Card" : "Online");

/**
 * Records money that Razorpay has confirmed. Safe to call again for the same
 * payment: checkout and webhook often both report it.
 */
export async function settlePayment(razorpayOrderId: string, razorpayPaymentId: string, method?: string) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "razorpayOrderId" = ${razorpayOrderId} FOR UPDATE`;
    const payment = await tx.payment.findUnique({ where: { razorpayOrderId } });
    if (!payment) throw new PaymentError("Payment not found", 404);
    if (payment.status === "PAID") return payment;

    let accepted = false;

    if (payment.orderId) {
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${payment.orderId} FOR UPDATE`;
      const updated = await tx.order.updateMany({
        where: { id: payment.orderId, status: { not: "CANCELLED" }, paymentStatus: "UNPAID" },
        data: { paymentStatus: "PAID", paymentMode: tillMode(method) }
      });
      accepted = updated.count === 1;
    } else if (payment.pongalBookingId) {
      await tx.$queryRaw`SELECT "id" FROM "PongalBooking" WHERE "id" = ${payment.pongalBookingId} FOR UPDATE`;
      const updated =
        payment.purpose === "PONGAL_ADVANCE"
          ? await tx.pongalBooking.updateMany({
              where: { id: payment.pongalBookingId, status: "PENDING_PAYMENT", advancePaymentStatus: { not: "PAID" } },
              data: { status: "CONFIRMED", advancePaymentStatus: "PAID" }
            })
          : await tx.pongalBooking.updateMany({
              where: {
                id: payment.pongalBookingId,
                status: "CONFIRMED",
                advancePaymentStatus: "PAID",
                balancePaymentStatus: { not: "PAID" }
              },
              data: { balancePaymentStatus: "PAID" }
            });
      accepted = updated.count === 1;
    }

    return tx.payment.update({
      where: { id: payment.id },
      data: { status: "PAID", razorpayPaymentId, needsRefund: !accepted, failureReason: null }
    });
  });
}

/** Asks Razorpay what really happened, capturing an authorised payment. */
export async function confirmWithRazorpay(
  payment: { razorpayOrderId: string; amountPaise: number },
  razorpayPaymentId: string
) {
  const gateway = requireGateway();
  let found: GatewayPayment;
  try {
    found = await gateway.fetchPayment(razorpayPaymentId);
    if (found.order_id === payment.razorpayOrderId && found.status === "authorized") {
      try {
        found = await gateway.capturePayment(razorpayPaymentId, payment.amountPaise);
      } catch {
        // Already captured by the automatic setting or the webhook.
        found = await gateway.fetchPayment(razorpayPaymentId);
      }
    }
  } catch {
    throw new PaymentError(
      "Could not confirm the payment with Razorpay yet. Do not pay again; check the status in a minute.",
      502
    );
  }

  if (
    found.order_id !== payment.razorpayOrderId ||
    found.amount !== payment.amountPaise ||
    found.currency !== "INR" ||
    found.status !== "captured"
  ) {
    throw new PaymentError("Razorpay has not completed this payment", 409);
  }

  return settlePayment(payment.razorpayOrderId, razorpayPaymentId, found.method);
}

/** What the browser sends back after Razorpay Checkout. */
export async function verifyCheckout(
  body: Record<string, unknown>,
  owns: (payment: { companyId: string; outletId: string; purpose: PaymentPurpose; pongalBookingId: string | null }) => boolean
) {
  const orderId = body.razorpay_order_id;
  const paymentId = body.razorpay_payment_id;
  const signature = body.razorpay_signature;
  if (typeof orderId !== "string" || typeof paymentId !== "string" || typeof signature !== "string") {
    throw new PaymentError("razorpay_order_id, razorpay_payment_id and razorpay_signature are required");
  }

  const gateway = requireGateway();
  const payment = await prisma.payment.findUnique({ where: { razorpayOrderId: orderId } });
  if (!payment || !owns(payment)) throw new PaymentError("Payment not found", 404);
  if (!gateway.verifyCheckout(orderId, paymentId, signature)) {
    throw new PaymentError("Payment signature is not valid", 400);
  }

  const settled =
    payment.status === "PAID" ? payment : await confirmWithRazorpay(payment, paymentId);

  return { status: settled.status, needsRefund: settled.needsRefund, purpose: settled.purpose };
}

interface WebhookEvent {
  event?: string;
  payload?: { payment?: { entity?: GatewayPayment & { error_description?: string } } };
}

export async function handleWebhookEvent(body: WebhookEvent) {
  const entity = body.payload?.payment?.entity;
  if (!entity?.order_id) return "ignored";

  const payment = await prisma.payment.findUnique({ where: { razorpayOrderId: entity.order_id } });
  if (!payment) return "ignored";

  if (body.event === "payment.failed") {
    await prisma.payment.updateMany({
      where: { id: payment.id, status: "CREATED" },
      data: { status: "FAILED", failureReason: entity.error_description?.slice(0, 300) ?? "Payment failed" }
    });
    return "recorded";
  }

  if (!["payment.authorized", "payment.captured", "order.paid"].includes(body.event ?? "")) return "ignored";
  if (entity.amount !== payment.amountPaise || entity.currency !== "INR") return "ignored";

  if (entity.status === "captured") await settlePayment(entity.order_id, entity.id, entity.method);
  else if (payment.status !== "PAID") await confirmWithRazorpay(payment, entity.id);
  return "recorded";
}
