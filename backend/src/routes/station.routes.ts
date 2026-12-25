import { Router } from "express";
import {
  createStation,
  getStations,
  getStationById,
  updateStation,
  deactivateStation
} from "../controllers/station.controller";
import { authenticate } from "../middleware/auth";
import { authorize } from "../middleware/authorize";

const router = Router();

router.use(authenticate);

router.post("/", authorize("station:create"), createStation);
router.get("/", authorize("station:read"), getStations);
router.get("/:id", authorize("station:read"), getStationById);
router.patch("/:id", authorize("station:update"), updateStation);
router.delete("/:id", authorize("station:update"), deactivateStation);

export default router;