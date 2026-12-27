
import { Router } from "express";
import { authenticate } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  createMenuItem,
  getMenuItems,
  updateMenuItem,
  deactivateMenuItem
} from "../controllers/menu.controller";

const router = Router();

router.use(authenticate);

router.get("/", authorize("menu:read"), getMenuItems);

router.post("/", authorize("menu:create"), createMenuItem);

router.patch("/:id", authorize("menu:update"), updateMenuItem);

router.delete("/:id", authorize("menu:update"), deactivateMenuItem);

export default router;
