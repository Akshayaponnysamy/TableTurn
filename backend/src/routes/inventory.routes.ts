import { Router } from "express";
import { authenticate } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  getOutletInventory,
  assignMenuToOutlet,
  updateOutletInventory
} from "../controllers/inventory.controller";

const router = Router();

router.use(authenticate);

router.get(
  "/outlet/:outletId",
  authorize("menu:read"),
  getOutletInventory
);

router.post(
  "/assign",
  authorize("inventory:update"),
  assignMenuToOutlet
);

router.patch(
  "/outlet/:outletId/:inventoryId",
  authorize("inventory:update"),
  updateOutletInventory
);

export default router;
