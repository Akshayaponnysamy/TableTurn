import { Server as HttpServer } from "node:http";
import { Server, Socket } from "socket.io";
import jwt from "jsonwebtoken";
import { prisma } from "./prisma";

interface SocketUser {
  id: string;
  companyId: string;
  outletId: string | null;
  role: string;
  expiresAt?: number;
}

interface AuthenticatedSocket extends Socket {
  user?: SocketUser;
}

let io: Server | null = null;

export function allowedOrigins(): string[] | true {
  const list = (process.env.FRONTEND_URL ?? "")
    .split(",")
    .map(origin => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  return list.length ? list : true;
}

export function initializeSocket(httpServer: HttpServer): Server {
  if (io) return io;

  io = new Server(httpServer, {
    cors: {
      origin: allowedOrigins(),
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
          outletId: true,
          role: true
        }
      });

      if (!staff) {
        return next(new Error("Staff access denied"));
      }

      socket.user = {
        id: staff.id,
        companyId: staff.companyId,
        outletId: staff.outletId,
        role: staff.role,
        expiresAt: decoded.exp ? decoded.exp * 1000 : undefined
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

    // Keep each socket subscribed to only its currently selected station.
    let activeStationId: string | null = null;
    // Drop the connection when the login token expires.
    if (user.expiresAt) {
      const timer = setTimeout(
        () => socket.disconnect(true),
        Math.max(0, user.expiresAt - Date.now())
      );
      socket.on("disconnect", () => clearTimeout(timer));
    }

    socket.on("outlet:join", async (payload, callback) => {
      const requestedOutletId = payload?.outletId;

      const requestedOutlet =
        typeof requestedOutletId === "string"
          ? await prisma.outlet.findFirst({
              where: {
                id: requestedOutletId,
                companyId: user.companyId,
                isActive: true
              },
              select: { id: true }
            }).catch(() => null)
          : null;

      const allowed =
        Boolean(requestedOutlet) &&
        (
          user.role === "OWNER" ||
          user.role === "ADMIN" ||
          !user.outletId ||
          requestedOutletId === user.outletId
        );

      if (!allowed) {
        callback?.({
          success: false,
          message: "Access denied to this outlet"
        });
        return;
      }

      await socket.join(`outlet:${requestedOutletId}`);

      callback?.({
        success: true,
        outletId: requestedOutletId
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
            ...(!(user.role === "OWNER" || user.role === "ADMIN") && user.outletId && { outletId: user.outletId }),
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

        if (activeStationId && activeStationId !== station.id) {
          await socket.leave(`station:${activeStationId}`);
        }

        await socket.join(`station:${station.id}`);
        activeStationId = station.id;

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

    // Older event names, kept so that screens written against them still work.
    socket.on("join-station", async (stationId: unknown) => {
      const station = typeof stationId === "string"
        ? await prisma.station.findFirst({
            where: {
              id: stationId,
              companyId: user.companyId,
              ...(!(user.role === "OWNER" || user.role === "ADMIN") && user.outletId && { outletId: user.outletId }),
              isActive: true
            },
            select: { id: true, name: true }
          }).catch(() => null)
        : null;

      if (!station) {
        socket.emit("station-error", { message: "Station not found or access denied" });
        return;
      }

      if (activeStationId && activeStationId !== station.id) {
        await socket.leave(`station:${activeStationId}`);
      }

      await socket.join(`station:${station.id}`);
      activeStationId = station.id;
      socket.emit("station-joined", { stationId: station.id, stationName: station.name });
    });

    // Outlet staff join their outlet; company-level staff join every outlet.
    const outletIds =
      user.role === "OWNER" ||
      user.role === "ADMIN" ||
      !user.outletId
        ? (await prisma.outlet.findMany({
            where: { companyId: user.companyId, isActive: true },
            select: { id: true }
          }).catch(() => [])).map(outlet => outlet.id)
        : [user.outletId];

    await socket.join(outletIds.map(id => `outlet:${id}`));

    socket.emit("socket:ready", {
      staffId: user.id,
      outletId: user.outletId,
      outletIds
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

/** Each socket receives the event once, even if it is in several rooms. */
export function emitToRooms(
  outletId: string,
  stationIds: string[],
  event: string,
  payload: unknown
): void {
  const rooms = [`outlet:${outletId}`, ...stationIds.map(id => `station:${id}`)];
  io?.to(rooms).emit(event, payload);
}

export function getSocketServer(): Server | null {
  return io;
}
