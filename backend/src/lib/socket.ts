import { Server as HttpServer } from "node:http";
import { Server, Socket } from "socket.io";
import jwt from "jsonwebtoken";
import { prisma } from "./prisma";

interface SocketUser {
  id: string;
  companyId: string;
  outletId: string;
}

interface AuthenticatedSocket extends Socket {
  user?: SocketUser;
}

let io: Server | null = null;

export function initializeSocket(httpServer: HttpServer): Server {
  if (io) return io;

  io = new Server(httpServer, {
    cors: {
      origin: process.env.FRONTEND_URL
        ? process.env.FRONTEND_URL.split(",")
        : true,
      methods: ["GET", "POST"]
    }
  });

  io.use(async (socket: AuthenticatedSocket, next) => {
    try {
      const token = socket.handshake.auth?.token;

      if (!token || typeof token !== "string") {
        return next(new Error("Authentication required"));
      }

      const secret = process.env.JWT_SECRET;

      if (!secret) {
        return next(new Error("JWT_SECRET is not configured"));
      }

      const decoded = jwt.verify(token, secret);

      if (typeof decoded === "string" || !decoded.sub || !decoded.companyId) {
        return next(new Error("Invalid authentication token"));
      }

      const staff = await prisma.staff.findFirst({
        where: {
          id: decoded.sub,
          companyId: decoded.companyId,
          isActive: true
        },
        select: {
          id: true,
          companyId: true,
          outletId: true
        }
      });

      if (!staff || !staff.outletId) {
        return next(new Error("Staff access denied"));
      }

      socket.user = {
        id: staff.id,
        companyId: staff.companyId,
        outletId: staff.outletId
      };

      next();
    } catch {
      next(new Error("Invalid or expired authentication token"));
    }
  });

  io.on("connection", async (socket: AuthenticatedSocket) => {
    const user = socket.user;

    if (!user) {
      socket.disconnect(true);
      return;
    }

    await socket.join(`outlet:${user.outletId}`);

    socket.emit("socket:ready", {
      staffId: user.id,
      outletId: user.outletId
    });

    socket.on("outlet:join", (payload, callback) => {
      const requestedOutletId = payload?.outletId;

      if (requestedOutletId !== user.outletId) {
        callback?.({
          success: false,
          message: "Access denied to this outlet"
        });
        return;
      }

      callback?.({
        success: true,
        outletId: user.outletId
      });
    });

    socket.on("station:join", async (payload, callback) => {
      try {
        const stationId = payload?.stationId;

        if (!stationId || typeof stationId !== "string") {
          callback?.({
            success: false,
            message: "Valid stationId is required"
          });
          return;
        }

        const station = await prisma.station.findFirst({
          where: {
            id: stationId,
            companyId: user.companyId,
            outletId: user.outletId,
            isActive: true
          },
          select: {
            id: true
          }
        });

        if (!station) {
          callback?.({
            success: false,
            message: "Station access denied"
          });
          return;
        }

        await socket.join(`station:${station.id}`);

        callback?.({
          success: true,
          stationId: station.id
        });
      } catch {
        callback?.({
          success: false,
          message: "Unable to join station"
        });
      }
    });
  });

  return io;
}

export function emitToOutlet(
  outletId: string,
  event: string,
  payload: unknown
): void {
  io?.to(`outlet:${outletId}`).emit(event, payload);
}

export function emitToStation(
  stationId: string,
  event: string,
  payload: unknown
): void {
  io?.to(`station:${stationId}`).emit(event, payload);
}

export function getSocketServer(): Server | null {
  return io;
}
