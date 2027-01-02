import { Router } from "express";
import {
  getPublicPongalEvent,
  getPublicPongalOutlets,
  getPublicPongalMenu,
  getPublicPongalSlots
} from "../controllers/pongal-public.controller";
import {
  customerBookingStatus,
  getPaymentConfig,
  payBookingAsCustomer,
  verifyCustomerPayment
} from "../controllers/payment.controller";
import { rateLimit } from "../middleware/rate-limit";
import { createPublicPongalBooking } from "../controllers/pongal-booking.controller";

const router = Router();

router.get("/:slug", getPublicPongalEvent);
router.get("/:slug/outlets", getPublicPongalOutlets);
router.get("/:slug/outlets/:outletId/menu", getPublicPongalMenu);
router.get("/:slug/outlets/:outletId/slots", getPublicPongalSlots);
// No login here, so each address gets a limited number of tries.
const bookingLimit = rateLimit({ max: 20, windowMs: 10 * 60_000 });
const paymentLimit = rateLimit({ max: 60, windowMs: 10 * 60_000 });

router.post("/:slug/bookings", bookingLimit, createPublicPongalBooking);
router.get("/:slug/payment-config", getPaymentConfig);
router.post("/:slug/bookings/:bookingId/status", paymentLimit, customerBookingStatus);
router.post("/:slug/bookings/:bookingId/payment", paymentLimit, payBookingAsCustomer);
router.post("/:slug/bookings/:bookingId/payment/verify", paymentLimit, verifyCustomerPayment);

export default router;
