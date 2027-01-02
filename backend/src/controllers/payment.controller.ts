import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import {
  PaymentError,
  handleWebhookEvent,
  paymentConfig,
  startBookingPayment,
  startOrderPayment,
  verifyCheckout
} from "../services/payment.service";
import { sameSignature } from "../services/razorpay.gateway";
import { hasPermission } from "../utils/permissions";
import { outsideOwnOutlet } from "../utils/outlet-scope";

type Handler = (req: Request, res: Response) => Promise<unknown>;

const handle = (work: Handler) => async (req: Request, res: Response) => {
  try {
    const data = await work(req, res);
    if (!res.headersSent) res.json({ success: true, data });
  } catch (error) {
    const known = error instanceof PaymentError;
    if (!known) console.error("Payment request failed:", (error as Error).message);
    res.status(known ? error.status : 500).json({
      success: false,
      message: known ? error.message : "Unable to process the payment"
    });
  }
};

function checkOutlet(req: Request, outletId: string) {
  if (outsideOwnOutlet(req, outletId)) throw new PaymentError("You cannot access this outlet", 403);
}

export const getPaymentConfig = handle(async () => paymentConfig());

export const payOrder = handle(async req => {
  const orderId = String(req.params.orderId);
  const order = await prisma.order.findFirst({
    where: { id: orderId, outlet: { companyId: req.user!.companyId } },
    select: { outletId: true }
  });
  if (!order) throw new PaymentError("Order not found", 404);
  checkOutlet(req, order.outletId);
  return startOrderPayment(req.user!.companyId, orderId);
});

export const payBookingAtCounter = handle(async req => {
  const bookingId = String(req.params.bookingId);
  const booking = await prisma.pongalBooking.findFirst({
    where: { id: bookingId, companyId: req.user!.companyId },
    select: { outletId: true }
  });
  if (!booking) throw new PaymentError("Booking not found", 404);
  checkOutlet(req, booking.outletId);
  const purpose = req.body?.purpose === "balance" ? "PONGAL_BALANCE" : "PONGAL_ADVANCE";
  return startBookingPayment(req.user!.companyId, bookingId, purpose);
});

export const verifyStaffPayment = handle(async req => {
  const user = req.user!;
  return verifyCheckout(req.body ?? {}, payment =>
    payment.companyId === user.companyId &&
    !outsideOwnOutlet(req, payment.outletId) &&
    hasPermission(user.role, payment.purpose === "ORDER" ? "order:create" : "pongal:payment:update")
  );
});

/* Customer side. The booking's clientRequestId, which only the customer's browser has, is the proof. */
async function customerBooking(req: Request) {
  const clientRequestId = req.body?.clientRequestId;
  const booking =
    typeof clientRequestId === "string" && clientRequestId.length >= 16
      ? await prisma.pongalBooking.findFirst({
          where: { id: String(req.params.bookingId), clientRequestId, event: { slug: String(req.params.slug) } },
          include: {
            items: true,
            outlet: { select: { name: true, code: true } },
            slot: { select: { startsAt: true, endsAt: true } }
          }
        })
      : null;
  if (!booking) throw new PaymentError("Booking not found", 404);
  return booking;
}

export const customerBookingStatus = handle(async req => {
  const booking = await customerBooking(req);
  const { companyId, eventId, slotId, outletId, clientRequestId, ...shown } = booking;
  const lapsed =
    booking.status === "PENDING_PAYMENT" &&
    booking.reservationExpiresAt !== null &&
    booking.reservationExpiresAt <= new Date();
  return lapsed ? { ...shown, status: "EXPIRED" } : shown;
});

export const payBookingAsCustomer = handle(async req => {
  const booking = await customerBooking(req);
  const purpose = req.body?.purpose === "balance" ? "PONGAL_BALANCE" : "PONGAL_ADVANCE";
  return startBookingPayment(booking.companyId, booking.id, purpose);
});

export const verifyCustomerPayment = handle(async req => {
  const booking = await customerBooking(req);
  return verifyCheckout(req.body ?? {}, payment => payment.pongalBookingId === booking.id);
});

/** Mounted before the JSON parser: the signature is over the exact bytes. */
export const razorpayWebhook = handle(async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!secret) throw new PaymentError("Webhook is not set up on this server", 503);
  const signature = req.header("x-razorpay-signature") ?? "";
  if (!Buffer.isBuffer(req.body) || !sameSignature(secret, req.body, signature)) {
    res.status(400).json({ success: false, message: "Invalid webhook signature" });
    return;
  }
  let event;
  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch {
    throw new PaymentError("Invalid webhook body");
  }
  return handleWebhookEvent(event);
});
