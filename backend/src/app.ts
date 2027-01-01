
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
import pongalRoutes from "./routes/pongal.routes";
import publicPongalRoutes from "./routes/public-pongal.routes";

const app = express();

// Render puts one proxy in front of the server; this keeps req.ip the caller's.
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);

app.use(cors({ origin: allowedOrigins() }));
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

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/outlets", outletRoutes);
app.use("/api/v1/staff", staffRoutes);
app.use("/api/v1/stations", stationRoutes);
app.use("/api/v1/orders", orderRoutes);
app.use("/api/v1/menu", menuRoutes);
app.use("/api/v1/inventory", inventoryRoutes);
app.use("/api/v1/client-menu", clientMenuRoutes);
app.use("/api/v1/pongal", pongalRoutes);
// No login: customer website. Off until enabled in the Pongal settings.
app.use("/api/v1/public/pongal", publicPongalRoutes);

app.use((_req, res) => {
  res.status(404).json({ success: false, message: "Route not found" });
});

export default app;



