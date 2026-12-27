import { Router } from "express";
import { authenticate } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  getClientMenu,
  updateClientOutletMenuPrice
} from "../controllers/client-menu.controller";

const router = Router();

router.use(authenticate);

router.get(
  "/",
  authorize("menu:read"),
  getClientMenu
);

router.patch(
  "/:itemId/outlets/:outletId",
  authorize("menu:update"),
  updateClientOutletMenuPrice
);

export default router;
