import { Router } from "express";
import {
  createOutlet,
  getOutlets,
  getOutletById,
  updateOutlet,
  deactivateOutlet
} from "../controllers/outlet.controller";
import { authenticate } from "../middleware/auth";
import { authorize } from "../middleware/authorize";

const router = Router();

router.use(authenticate);

router.post("/", authorize("outlet:create"), createOutlet);
router.get("/", authorize("outlet:read"), getOutlets);
router.get("/:id", authorize("outlet:read"), getOutletById);
router.patch("/:id", authorize("outlet:update"), updateOutlet);
router.delete("/:id", authorize("outlet:update"), deactivateOutlet);

export default router;