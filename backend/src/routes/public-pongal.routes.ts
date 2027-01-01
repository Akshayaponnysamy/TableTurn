import { Router } from "express";
import { rateLimit } from "../middleware/rate-limit";
import {
  bookingInfo,
  publicAvailability,
  publicBooking,
  publicStatus
} from "../controllers/public-pongal.controller";

const router = Router();
const minute = 60_000;

router.use(rateLimit({ max: 120, windowMs: minute }));
router.get("/:companyId", bookingInfo);
router.get("/:companyId/availability", publicAvailability);
router.post("/:companyId/bookings", rateLimit({ max: 10, windowMs: 10 * minute }), publicBooking);
router.get("/:companyId/bookings/:token", rateLimit({ max: 20, windowMs: 10 * minute }), publicStatus);

export default router;
