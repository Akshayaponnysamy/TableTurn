import express from "express";
import cors from "cors";
import authRoutes from "./routes/auth.routes";
import outletRoutes from "./routes/outlet.routes";
import staffRoutes from "./routes/staff.routes";
import stationRoutes from "./routes/station.routes";

const app = express();

app.use(cors());
app.use(express.json());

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

app.use((_req, res) => {
  res.status(404).json({ success: false, message: "Route not found" });
});

export default app;
