import { timingSafeEqual } from "node:crypto";
import { prisma } from "./lib/prisma";
import express from "express";
import cors from "cors";
import { allowedOrigins } from "./lib/socket";
import authRoutes from "./routes/auth.routes";
import outletRoutes from "./routes/outlet.routes";
import staffRoutes from "./routes/staff.routes";
import stationRoutes from "./routes/station.routes";
import orderRoutes from "./routes/order.routes";
import menuRoutes from "./routes/menu.routes";
import inventoryRoutes from "./routes/inventory.routes";
import clientMenuRoutes from "./routes/client-menu.routes";
import pongalPublicRoutes from "./routes/pongal-public.routes";
import pongalAdminRoutes from "./routes/pongal-admin.routes";
import paymentRoutes from "./routes/payment.routes";
import { razorpayWebhook } from "./controllers/payment.controller";

const app = express();

// Behind a hosting proxy every visitor would otherwise share one address and one rate limit.
app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS ?? (process.env.NODE_ENV === "production" ? 1 : 0)));
app.use(cors({ origin: allowedOrigins() }));
// Before the JSON parser: Razorpay signs the raw body.
app.post("/api/v1/payments/webhook", express.raw({ type: () => true, limit: "1mb" }), razorpayWebhook);
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "OK", message: "TableTurn backend is running" });
});

app.get("/api/v1/health", (_req, res) => {
  res.json({
    status: "OK",
    service: "TableTurn API",
    message: "Backend is healthy",
    timestamp: new Date().toISOString()
  });
});
app.get("/api/v1/internal/account-check", async (req, res) => {
  try {
    const expected = process.env.ACCOUNT_DIAGNOSTIC_TOKEN;
    const supplied = req.get("x-account-diagnostic-token") ?? "";

    if (
      !expected ||
      Buffer.byteLength(expected) !== Buffer.byteLength(supplied) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))
    ) {
      return res.status(404).json({ success: false });
    }

    const companyId = "cmydxkrcz0000ufcsw2nofmlm";
    const email = "owner@tableturn.test";

    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true }
    });

    const staff = await prisma.staff.findFirst({
      where: { companyId, email },
      select: { id: true, role: true, isActive: true }
    });

    return res.json({
      companyFound: Boolean(company),
      staffFound: Boolean(staff),
      staffActive: staff?.isActive ?? null,
      staffRole: staff?.role ?? null
    });
  } catch {
    return res.status(500).json({ success: false });
  }
});

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/outlets", outletRoutes);
app.use("/api/v1/staff", staffRoutes);
app.use("/api/v1/stations", stationRoutes);
app.use("/api/v1/orders", orderRoutes);
app.use("/api/v1/menu", menuRoutes);
app.use("/api/v1/inventory", inventoryRoutes);
app.use("/api/v1/client-menu", clientMenuRoutes);
app.use("/api/v1/public/pongal", pongalPublicRoutes);
app.use("/api/v1/pongal/admin", pongalAdminRoutes);
app.use("/api/v1/payments", paymentRoutes);

app.use((_req, res) => {
  res.status(404).json({ success: false, message: "Route not found" });
});

export default app;
