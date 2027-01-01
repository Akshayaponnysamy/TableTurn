import { Router } from "express";
import {
  getPublicPongalEvent,
  getPublicPongalOutlets,
  getPublicPongalMenu,
  getPublicPongalSlots
} from "../controllers/pongal-public.controller";
import { createPublicPongalBooking } from "../controllers/pongal-booking.controller";

const router = Router();

router.get("/:slug", getPublicPongalEvent);
router.get("/:slug/outlets", getPublicPongalOutlets);
router.get("/:slug/outlets/:outletId/menu", getPublicPongalMenu);
router.get("/:slug/outlets/:outletId/slots", getPublicPongalSlots);
router.post("/:slug/bookings", createPublicPongalBooking);

export default router;
