
import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, Server as HttpServer } from "node:http";
import { io as createClient, Socket as ClientSocket } from "socket.io-client";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

import app from "../app";
import { prisma } from "../lib/prisma";
import {
    initializeSocket,
    emitToOutlet,
    emitToStation
} from "../lib/socket";
import { StaffRole } from "../generated/prisma/client";

let httpServer: HttpServer;
let socketServer: ReturnType<typeof initializeSocket>;
let baseUrl = "";

let companyId = "";
let outletA = "";
let outletB = "";
let stationA = "";
let staffA = "";
let tokenA = "";
let tokenManager = "";

const clients: ClientSocket[] = [];

function connect(token: string): Promise<ClientSocket> {
    return new Promise((resolve, reject) => {
        const socket = createClient(baseUrl, {
            auth: { token },
            transports: ["websocket"],
            reconnection: false,
            timeout: 3000
        });

        clients.push(socket);

        let connected = false;
        let ready = false;

        const finish = () => {
            if (connected && ready) resolve(socket);
        };

        socket.once("connect", () => {
            connected = true;
            finish();
        });

        socket.once("socket:ready", () => {
            ready = true;
            finish();
        });

        socket.once("connect_error", (error) => {
            reject(error);
        });
    });
}

function waitForEvent(
    socket: ClientSocket,
    event: string
): Promise<any> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error(`Timeout waiting for ${event}`));
        }, 3000);

        socket.once(event, (data) => {
            clearTimeout(timer);
            resolve(data);
        });
    });
}

function joinRoom(
    socket: ClientSocket,
    event: string,
    payload: object
): Promise<any> {
    return new Promise((resolve, reject) => {
        socket.timeout(3000).emit(
            event,
            payload,
            (error: Error | null, result: any) => {
                if (error) {
                    reject(error);
                    return;
                }

                resolve(result);
            }
        );
    });
}

before(async () => {
    const secret = process.env.JWT_SECRET;

    if (!secret) {
        throw new Error("JWT_SECRET is required");
    }

    const company = await prisma.company.create({
        data: {
            name: `Socket Test ${Date.now()}`
        }
    });

    companyId = company.id;

    const outlet1 = await prisma.outlet.create({
        data: {
            name: "Socket Outlet A",
            code: `SOA-${Date.now()}`,
            companyId
        }
    });

    const outlet2 = await prisma.outlet.create({
        data: {
            name: "Socket Outlet B",
            code: `SOB-${Date.now()}`,
            companyId
        }
    });

    outletA = outlet1.id;
    outletB = outlet2.id;

    const station = await prisma.station.create({
        data: {
            name: "Kitchen A",
            outletId: outletA,
            companyId
        }
    });

    stationA = station.id;

    const staff = await prisma.staff.create({
        data: {
            name: "Socket Test Owner",
            email: `socket-${Date.now()}@example.com`,
            passwordHash: await bcrypt.hash("TestPassword123!", 10),
            role: StaffRole.OWNER,
            companyId,
            outletId: outletA
        }
    });

    staffA = staff.id;

    tokenA = jwt.sign(
        { companyId },
        secret,
        {
            subject: staffA,
            expiresIn: "1h"
        }
    );

    const manager = await prisma.staff.create({
        data: {
            name: "Socket Test Manager",
            email: `socket-manager-${Date.now()}@example.com`,
            passwordHash: await bcrypt.hash("TestPassword123!", 10),
            role: StaffRole.MANAGER,
            companyId,
            outletId: outletA
        }
    });

    tokenManager = jwt.sign(
        { companyId },
        secret,
        {
            subject: manager.id,
            expiresIn: "1h"
        }
    );
    httpServer = createServer(app);
    socketServer = initializeSocket(httpServer);

    await new Promise<void>((resolve, reject) => {
        httpServer.once("error", reject);
        httpServer.listen(0, resolve);
    });

    const address = httpServer.address();

    if (!address || typeof address === "string") {
        throw new Error("Unable to start socket test server");
    }

    baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
    for (const client of clients) {
        client.disconnect();
    }

    if (socketServer) {
        await new Promise<void>((resolve) => {
            socketServer.close(() => resolve());
        });
    }

    if (httpServer?.listening) {
        await new Promise<void>((resolve) => {
            httpServer.close(() => resolve());
        });
    }

    if (companyId) {
        await prisma.staff.deleteMany({
            where: { companyId }
        });

        await prisma.station.deleteMany({
            where: { companyId }
        });

        await prisma.outlet.deleteMany({
            where: { companyId }
        });

        await prisma.company.deleteMany({
            where: { id: companyId }
        });
    }
});

test("Valid JWT connects and joins assigned outlet", async () => {
    const socket = await connect(tokenA);

    assert.ok(socket.connected);
    assert.ok(socket.id);

    assert.ok(
        socketServer.sockets.adapter.rooms
            .get(`outlet:${outletA}`)
            ?.has(socket.id!)
    );
});

test("Invalid JWT is rejected", async () => {
    await assert.rejects(
        connect("invalid-token"),
        /Invalid|expired|Authentication/
    );
});

test("OWNER can join another active outlet in the same company", async () => {
    const socket = await connect(tokenA);

    const result = await joinRoom(socket, "outlet:join", {
        outletId: outletB
    });

    assert.equal(result.success, true);

    assert.equal(
        socketServer.sockets.adapter.rooms
            .get(`outlet:${outletB}`)
            ?.has(socket.id!),
        true
    );
});

test("MANAGER cannot join another outlet in the same company", async () => {
    const socket = await connect(tokenManager);

    const result = await joinRoom(socket, "outlet:join", {
        outletId: outletB
    });

    assert.equal(result.success, false);

    assert.equal(
        socketServer.sockets.adapter.rooms
            .get(`outlet:${outletB}`)
            ?.has(socket.id!) ?? false,
        false
    );
});
test("Authorized staff can join assigned kitchen station", async () => {
    const socket = await connect(tokenA);

    const result = await joinRoom(socket, "station:join", {
        stationId: stationA
    });

    assert.equal(result.success, true);
    assert.equal(result.stationId, stationA);

    // Verify actual station room membership
    assert.ok(
        socketServer.sockets.adapter.rooms
            .get(`station:${stationA}`)
            ?.has(socket.id!)
    );
});
test("Outlet and station events reach connected screens", async () => {
  const socket = await connect(tokenA);

  const joined = await joinRoom(socket, "station:join", {
    stationId: stationA
  });

  assert.equal(joined.success, true);

  const outletEvent = waitForEvent(socket, "inventory:updated");
  const stationEvent = waitForEvent(socket, "order:created");

  emitToOutlet(outletA, "inventory:updated", {
    outletId: outletA,
    items: []
  });

  emitToStation(stationA, "order:created", {
    id: "socket-test-order"
  });

  const [inventory, order] = await Promise.all([
    outletEvent,
    stationEvent
  ]);

  assert.equal(inventory.outletId, outletA);
  assert.equal(order.id, "socket-test-order");
});
