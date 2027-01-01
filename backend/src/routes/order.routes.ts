import { Router } from "express";
import {
  createOrderController,
  getOrderController,
  getOutletOrdersController,
  getKitchenQueueController,
  updateOrderStatusController,
  cancelOrderController
} from "../controllers/order.controller";
import { authenticate } from "../middleware/auth";
import { authorize } from "../middleware/authorize";

const router = Router();

router.use(authenticate);

// Create order
router.post(
  "/",
  authorize("order:create"),
  createOrderController
);

// Kitchen queue - keep static routes before dynamic order routes.
router.get(
  "/kitchen/:outletId/:stationId",
  authorize("order:read"),
  getKitchenQueueController
);

// Till order listing
router.get(
  "/outlet/:outletId",
  authorize("order:read"),
  getOutletOrdersController
);

// Order details
router.get(
  "/:orderId",
  authorize("order:read"),
  getOrderController
);

// Order status lifecycle
router.patch(
  "/:orderId/status",
  authorize("order:update"),
  updateOrderStatusController
);

// Cancel order and restore stock
router.post(
  "/:orderId/cancel",
  authorize("order:update"),
  cancelOrderController
);

export default router;
