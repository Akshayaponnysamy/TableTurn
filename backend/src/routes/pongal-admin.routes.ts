import { Router } from "express";
import { authenticate } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  getPongalAdminOverviewController,
  getPongalAdminBookingsController,
  getPongalAdminKitchenReportController,
  markPongalAdvancePaidController,
  markPongalBalancePaidController,
  cancelPongalBookingController,
  updatePongalKitchenStatusController,
  updatePongalEventController,
  createPongalEventController,
  createPongalMenuItemController,
  updatePongalMenuItemController,
  configurePongalOutletMenuItemController,
  createPongalSlotController,
  updatePongalSlotController
} from "../controllers/pongal-admin.controller";

const router = Router();

router.use(authenticate);

// Pongal event configuration and outlet data
router.get(
  "/overview",
  authorize("pongal:read"),
  getPongalAdminOverviewController
);

// Pongal booking list
router.get(
  "/bookings",
  authorize("pongal:read"),
  getPongalAdminBookingsController
);

// Kitchen collection report
router.get(
  "/kitchen-report",
  authorize("pongal:read"),
  getPongalAdminKitchenReportController
);

// Mark advance payment received
router.patch(
  "/bookings/:bookingId/advance-payment",
  authorize("pongal:payment:update"),
  markPongalAdvancePaidController
);

// Mark balance payment received
router.patch(
  "/bookings/:bookingId/balance-payment",
  authorize("pongal:payment:update"),
  markPongalBalancePaidController
);

router.post(
  "/bookings/:bookingId/cancel",
  authorize("pongal:update"),
  cancelPongalBookingController
);

// Update kitchen preparation status
router.patch(
  "/bookings/:bookingId/kitchen-status",
  authorize("pongal:kitchen:update"),
  updatePongalKitchenStatusController
);

// Create a new Pongal event
router.post(
  "/events",
  authorize("pongal:configure"),
  createPongalEventController
);

// Pongal event configuration
router.patch(
  "/event",
  authorize("pongal:configure"),
  updatePongalEventController
);

// Shared Pongal menu configuration
router.post(
  "/menu-items",
  authorize("pongal:configure"),
  createPongalMenuItemController
);

router.patch(
  "/menu-items/:menuItemId",
  authorize("pongal:configure"),
  updatePongalMenuItemController
);

// Outlet-specific menu pricing and availability
router.put(
  "/outlets/:outletId/menu-items/:menuItemId",
  authorize("pongal:configure"),
  configurePongalOutletMenuItemController
);

// Collection slot configuration
router.post(
  "/outlets/:outletId/slots",
  authorize("pongal:configure"),
  createPongalSlotController
);

router.patch(
  "/slots/:slotId",
  authorize("pongal:configure"),
  updatePongalSlotController
);
export default router;
