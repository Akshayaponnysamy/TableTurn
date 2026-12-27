import { Router } from "express";
import {
  createStaff,
  getStaff,
  getStaffById,
  updateStaff,
  deactivateStaff
} from "../controllers/staff.controller";
import { authenticate } from "../middleware/auth";
import { authorize } from "../middleware/authorize";

const router = Router();

router.use(authenticate);

router.post("/", authorize("staff:create"), createStaff);
router.get("/", authorize("staff:read"), getStaff);
router.get("/:id", authorize("staff:read"), getStaffById);
router.patch("/:id", authorize("staff:update"), updateStaff);
router.delete("/:id", authorize("staff:update"), deactivateStaff);

export default router;