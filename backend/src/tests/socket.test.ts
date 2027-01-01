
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
import request from "supertest";
import { getBusinessDate } from "../services/inventory.service";
import { StaffRole } from "../generated/prisma/client";

let httpServer: HttpServer;
let socketServer: ReturnType<typeof initializeSocket>;
let baseUrl = "";

let companyId = "";
let outletA = "";
let outletB = "";
let stationA = "";
let stationB = "";
let staffA = "";
let tokenA = "";
let tokenManager = "";
let menuItemId = "";
let clientMenuItemId = "";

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


    const secondStation = await prisma.station.create({
        data: {
            name: "Kitchen B",
            outletId: outletA,
            companyId
        }
    });

    stationB = secondStation.id;
    stationA = station.id;
    const menu = await prisma.menuItem.create({
        data: { companyId, name: "Socket Recovery Test Item", price: "50.00" }
    });
    menuItemId = menu.id;

    const clientMenu = await prisma.clientMenuItem.create({
        data: {
            companyId,
            sourceRow: 1,
            clientItemCode: "SOCKET-" + Date.now(),
            name: "Socket Recovery Test Item",
            isActive: true,
            operationalMenuItemId: menuItemId
        }
    });
    clientMenuItemId = clientMenu.id;

    await prisma.clientOutletMenuPrice.create({
        data: { outletId: outletA, clientMenuItemId, companyId, price: "50.00", isAvailable: true }
    });

    await prisma.outletMenuItem.create({
        data: {
            outletId: outletA,
            menuItemId,
            assignedStationId: stationA,
            stockCount: 10,
            dailySold: 0,
            dailyLimit: null,
            businessDate: getBusinessDate(),
            isAvailable: true
        }
    });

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
        await prisma.order.deleteMany({
            where: { outletId: outletA }
        });

        await prisma.outletMenuItem.deleteMany({
            where: { outletId: outletA }
        });

        await prisma.clientOutletMenuPrice.deleteMany({
            where: { outletId: outletA }
        });

        await prisma.clientMenuItem.deleteMany({
            where: { companyId }
        });

        await prisma.menuItem.deleteMany({
            where: { companyId }
        });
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
test("Switching kitchen stations leaves the previous station room", async () => {
    const socket = await connect(tokenA);

    const firstJoin = await joinRoom(socket, "station:join", {
        stationId: stationA
    });

    assert.equal(firstJoin.success, true);

    assert.equal(
        socketServer.sockets.adapter.rooms
            .get(`station:${stationA}`)
            ?.has(socket.id!) ?? false,
        true
    );

    const secondJoin = await joinRoom(socket, "station:join", {
        stationId: stationB
    });

    assert.equal(secondJoin.success, true);
    assert.equal(secondJoin.stationId, stationB);

    assert.equal(
        socketServer.sockets.adapter.rooms
            .get(`station:${stationA}`)
            ?.has(socket.id!) ?? false,
        false,
        "Socket must leave the previously selected station"
    );

    assert.equal(
        socketServer.sockets.adapter.rooms
            .get(`station:${stationB}`)
            ?.has(socket.id!) ?? false,
        true,
        "Socket must join the newly selected station"
    );
});
test("new-ticket events are isolated to the assigned kitchen station", async () => {
    const kitchenA = await connect(tokenA);
    const kitchenB = await connect(tokenA);

    const joinedA = await joinRoom(kitchenA, "station:join", {
        stationId: stationA
    });
    const joinedB = await joinRoom(kitchenB, "station:join", {
        stationId: stationB
    });

    assert.equal(joinedA.success, true);
    assert.equal(joinedB.success, true);

    const receivedByA = waitForEvent(kitchenA, "new-ticket");

    let receivedByB = false;
    kitchenB.once("new-ticket", () => {
        receivedByB = true;
    });

    emitToStation(stationA, "new-ticket", {
        outletId: outletA,
        stationId: stationA,
        orderId: "station-isolation-test"
    });

    const payload = await receivedByA;

    await new Promise(resolve => setTimeout(resolve, 250));

    assert.equal(payload.stationId, stationA);
    assert.equal(payload.outletId, outletA);
    assert.equal(receivedByB, false);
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

test("Reconnected kitchen screen recovers orders missed while disconnected", async () => {
    const kitchenA = await connect(tokenA);
    const kitchenB = await connect(tokenA);

    const joinedA = await joinRoom(kitchenA, "station:join", {
        stationId: stationA
    });

    const joinedB = await joinRoom(kitchenB, "station:join", {
        stationId: stationB
    });

    assert.equal(joinedA.success, true);
    assert.equal(joinedB.success, true);

    const previousSocketId = kitchenA.id!;

    kitchenA.disconnect();

    await new Promise(resolve => setTimeout(resolve, 100));

    assert.equal(
        socketServer.sockets.adapter.rooms
            .get(`station:${stationA}`)
            ?.has(previousSocketId) ?? false,
        false
    );

    let ticketReceivedByB = false;
    kitchenB.once("new-ticket", () => {
        ticketReceivedByB = true;
    });

    // Create a real order while Kitchen A is disconnected.
    const createResponse = await request(app)
        .post("/api/v1/orders")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
            outletId: outletA,
            items: [{ clientMenuItemId, quantity: 1 }]
        });

    assert.equal(createResponse.status, 201);
    assert.equal(createResponse.body.success, true);

    const missedOrderId = createResponse.body.data.id;

    assert.ok(missedOrderId, "Created order should have an ID");

    await new Promise(resolve => setTimeout(resolve, 250));

    assert.equal(
        ticketReceivedByB,
        false,
        "Kitchen B must not receive Kitchen A's ticket"
    );

    const reconnected = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
            () => reject(new Error("Socket reconnection timed out")),
            3000
        );

        kitchenA.once("connect", () => {
            clearTimeout(timer);
            resolve();
        });
    });

    kitchenA.connect();
    await reconnected;

    assert.notEqual(kitchenA.id, previousSocketId);

    // Simulate the frontend rejoining its selected station.
    const rejoined = await joinRoom(kitchenA, "station:join", {
        stationId: stationA
    });

    assert.equal(rejoined.success, true);
    assert.equal(rejoined.stationId, stationA);

    assert.ok(
        socketServer.sockets.adapter.rooms
            .get(`station:${stationA}`)
            ?.has(kitchenA.id!)
    );

    // Simulate the frontend REST queue refresh after reconnect.
    const queueA = await request(app)
        .get(`/api/v1/orders/kitchen/${outletA}/${stationA}`)
        .set("Authorization", `Bearer ${tokenA}`);

    assert.equal(queueA.status, 200);

    assert.ok(
        queueA.body.data.some((order: { id: string }) => order.id === missedOrderId),
        "Kitchen A queue should recover the order created while disconnected"
    );

    const queueB = await request(app)
        .get(`/api/v1/orders/kitchen/${outletA}/${stationB}`)
        .set("Authorization", `Bearer ${tokenA}`);

    assert.equal(queueB.status, 200);

    assert.equal(
        queueB.body.data.some((order: { id: string }) => order.id === missedOrderId),
        false,
        "Kitchen B queue must not contain Kitchen A's order"
    );
});
