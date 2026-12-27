import "dotenv/config";
import { createServer } from "http";
import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import app from "./app";
import { prisma } from "./lib/prisma";

const PORT = Number(process.env.PORT) || 5000;

const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: true,
    credentials: true
  }
});

interface AuthenticatedStaff {
  id: string;
  name: string;
  email: string;
  role: string;
  companyId: string;
  outletId: string | null;
}

// Authenticate every Socket.IO connection using the existing login JWT.
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (typeof token !== "string" || !token) {
      return next(new Error("Authentication required"));
    }

    const secret = process.env.JWT_SECRET;

    if (!secret) {
      return next(new Error("Server authentication is not configured"));
    }

    const decoded = jwt.verify(token, secret);

    if (
      typeof decoded === "string" ||
      typeof decoded.sub !== "string" ||
      typeof decoded.companyId !== "string"
    ) {
      return next(new Error("Invalid token"));
    }

    const staff = await prisma.staff.findFirst({
      where: {
        id: decoded.sub,
        companyId: decoded.companyId,
        isActive: true
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        companyId: true,
        outletId: true
      }
    });

    if (!staff) {
      return next(new Error("Invalid staff account"));
    }

    socket.data.staff = staff as AuthenticatedStaff;

    next();
  } catch {
    next(new Error("Invalid or expired token"));
  }
});

io.on("connection", (socket) => {
  const staff = socket.data.staff as AuthenticatedStaff;

  console.log(`Kitchen socket connected: ${staff.name}`);

  // Allow authenticated staff to join only stations in their own outlet.
  socket.on("join-station", async (stationId: unknown) => {
    try {
      if (typeof stationId !== "string" || !stationId.trim()) {
        socket.emit("station-error", {
          message: "Invalid station ID"
        });
        return;
      }

      if (!staff.outletId) {
        socket.emit("station-error", {
          message: "Your staff account has no assigned outlet"
        });
        return;
      }

      const station = await prisma.station.findFirst({
        where: {
          id: stationId,
          companyId: staff.companyId,
          outletId: staff.outletId,
          isActive: true
        }
      });

      if (!station) {
        socket.emit("station-error", {
          message: "Station not found or access denied"
        });
        return;
      }

      await socket.join(`station:${station.id}`);

      socket.emit("station-joined", {
        stationId: station.id,
        stationName: station.name
      });

      console.log(`${staff.name} joined station: ${station.name}`);
    } catch (error) {
      console.error("Station join failed:", error);

      socket.emit("station-error", {
        message: "Unable to join station"
      });
    }
  });

  socket.on("disconnect", () => {
    console.log(`Kitchen socket disconnected: ${staff.name}`);
  });
});

httpServer.listen(PORT, () => {
  console.log(`TableTurn server running on port ${PORT}`);
  console.log("Socket.IO server is ready");
});
