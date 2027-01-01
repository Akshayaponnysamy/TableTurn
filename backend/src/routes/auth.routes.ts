import { Router } from "express";
import { login } from "../controllers/auth.controller";
import { rateLimit } from "../middleware/rate-limit";

const router = Router();
// Ten wrong passwords for one account from one address pause further tries.
const loginLimit = rateLimit({
  max: 10,
  windowMs: 5 * 60_000,
  onlyFailedLogins: true,
  key: req => `${req.ip}|${String(req.body?.email ?? "").trim().toLowerCase()}`
});
router.post("/login", loginLimit, login);

export default router;
