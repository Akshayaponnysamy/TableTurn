import { Router } from "express";
import { authenticate } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  getPaymentConfig,
  payBookingAtCounter,
  payOrder,
  verifyStaffPayment
} from "../controllers/payment.controller";

const router = Router();

router.use(authenticate);

router.get("/config", getPaymentConfig);
router.post("/orders/:orderId", authorize("order:create"), payOrder);
router.post("/pongal/:bookingId", authorize("pongal:payment:update"), payBookingAtCounter);
// The controller checks the permission that matches what is being paid.
router.post("/verify", verifyStaffPayment);

export default router;
