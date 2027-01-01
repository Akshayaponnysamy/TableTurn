import { Router } from "express";
import { authenticate } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  addBooking,
  collectBooking,
  listBookings,
  payBooking,
  readAvailability,
  readSettings,
  readSummary,
  removeBooking,
  saveSettings
} from "../controllers/pongal.controller";

const router = Router();
router.use(authenticate);

router.get("/settings", authorize("booking:report"), readSettings);
router.patch("/settings", authorize("booking:settings"), saveSettings);
router.get("/availability", authorize("booking:read"), readAvailability);
router.get("/summary", authorize("booking:report"), readSummary);
router.get("/bookings", authorize("booking:read"), listBookings);
router.post("/bookings", authorize("booking:create"), addBooking);
router.patch("/bookings/:id/payment", authorize("booking:pay"), payBooking);
router.post("/bookings/:id/collected", authorize("booking:pay"), collectBooking);
router.post("/bookings/:id/cancel", authorize("booking:cancel"), removeBooking);

export default router;
