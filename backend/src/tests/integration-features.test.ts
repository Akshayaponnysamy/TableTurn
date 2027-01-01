import "dotenv/config";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import request from "supertest";
import jwt from "jsonwebtoken";
import { io as connectSocket } from "socket.io-client";

process.env.MENU_IMPORT_QUEUE = `menu-import-test-${Date.now()}`;

import app from "../app";
import { prisma } from "../lib/prisma";
import { initializeSocket } from "../lib/socket";
import { startImportWorker, stopImports } from "../queues/menu-import.queue";
import { parseCsv } from "../services/menu-import.service";
import { getBusinessDate } from "../services/inventory.service";

async function setup() {
  const company = await prisma.company.create({ data: { name: `Feature Test ${Date.now()}` } });
  const outlet = await prisma.outlet.create({ data: { name: "A", code: "A", companyId: company.id } });
  const other = await prisma.outlet.create({ data: { name: "B", code: "B", companyId: company.id } });
  const staff = async (role: "OWNER" | "MANAGER", outletId: string | null) => {
    const user = await prisma.staff.create({
      data: { name: role, email: `${role}${Math.random()}@t.test`, role, companyId: company.id, outletId, passwordHash: "x" }
    });
    return jwt.sign({ companyId: company.id }, process.env.JWT_SECRET!, { subject: user.id, expiresIn: "5m" });
  };
  return { company, outlet, other, owner: await staff("OWNER", null), manager: await staff("MANAGER", outlet.id) };
}

async function cleanup(companyId: string) {
  await prisma.order.deleteMany({ where: { outlet: { companyId } } });
  await prisma.outletMenuItem.deleteMany({ where: { outlet: { companyId } } });
  await prisma.clientMenuItem.deleteMany({ where: { companyId } });
  await prisma.menuItem.deleteMany({ where: { companyId } });
  await prisma.staff.deleteMany({ where: { companyId } });
  await prisma.company.delete({ where: { id: companyId } });
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
// Creates an operational item, its linked client-menu item,
// outlet-specific price, and inventory for order integration tests.
async function createOrderableItem(
  s: Awaited<ReturnType<typeof setup>>,
  outletId: string,
  name: string,
  price: number,
  stockCount: number
) {
  const operational = await prisma.menuItem.create({
    data: {
      companyId: s.company.id,
      name,
      price: String(price)
    }
  });

  const clientMenu = await prisma.clientMenuItem.create({
    data: {
      companyId: s.company.id,
      sourceRow: 1,
      name,
      isActive: true,
      operationalMenuItemId: operational.id
    }
  });

  await prisma.clientOutletMenuPrice.create({
    data: {
      outletId,
      clientMenuItemId: clientMenu.id,
      companyId: s.company.id,
      price: String(price),
      isAvailable: true
    }
  });

  await prisma.outletMenuItem.create({
    data: {
      outletId,
      menuItemId: operational.id,
      stockCount,
      dailySold: 0,
      businessDate: getBusinessDate(),
      isAvailable: true
    }
  });

  return {
    clientMenuItemId: clientMenu.id,
    operationalMenuItemId: operational.id
  };
}

// Socket.IO is initialised once per process, so the socket tests share a server.
const server = createServer(app);
const io = initializeSocket(server);
const socketUrl = new Promise<string>(resolve =>
  server.listen(0, () => resolve(`http://localhost:${(server.address() as any).port}`))
);
after(() => new Promise<void>(done => io.close(() => done())));

test("Retried order requests create one order and keep its details", async () => {
  const s = await setup();
  try {
    const item = await createOrderableItem(s, s.outlet.id, "Idli", 40, 10);
    const body = {
      outletId: s.outlet.id,
      items: [{ clientMenuItemId: item.clientMenuItemId, quantity: 2 }],
      clientRequestId: "req-1",
      customerName: "Asha",
      orderType: "Takeaway"
    };
    const replies = await Promise.all(
      [1, 2, 3].map(() => request(app).post("/api/v1/orders").set(auth(s.owner)).send(body))
    );
    assert.ok(replies.every(r => r.body.data?.id), JSON.stringify(replies.map(r => ({ status: r.status, body: r.body }))));
    assert.equal(new Set(replies.map(r => r.body.data.id)).size, 1);
    assert.equal(replies.filter(r => r.status === 201).length, 1);
    assert.equal(replies[0].body.data.customerName, "Asha");
    assert.equal(Number(replies[0].body.data.totalAmount), 80);
    const stock = await prisma.outletMenuItem.findFirstOrThrow({ where: { outletId: s.outlet.id } });
    assert.equal(stock.stockCount, 8);
  } finally {
    await cleanup(s.company.id);
  }
});

test("Twenty simultaneous orders sell exactly the available stock", async () => {
  const s = await setup();
  try {
    const item = await createOrderableItem(s, s.outlet.id, "Vada", 20, 12);
    const replies = await Promise.all(Array.from({ length: 20 }, () =>
      request(app).post("/api/v1/orders").set(auth(s.owner))
        .send({ outletId: s.outlet.id, items: [{ clientMenuItemId: item.clientMenuItemId, quantity: 1 }] })
    ));
    const codes = replies.map(r => r.status);
    assert.equal(codes.filter(c => c === 201).length, 12, codes.join());
    assert.equal(codes.filter(c => c === 409).length, 8, codes.join());
  } finally {
    await cleanup(s.company.id);
  }
});
test("A manager cannot change another outlet", async () => {
  const s = await setup();
  try {
    const station = await request(app).post("/api/v1/stations").set(auth(s.manager))
      .send({ name: "Tiffin", outletId: s.other.id });
    assert.equal(station.status, 403);
    const staff = await request(app).post("/api/v1/staff").set(auth(s.manager))
      .send({ name: "N", email: "n@t.test", password: "password123", outletId: s.other.id });
    assert.equal(staff.status, 403);
  } finally {
    await cleanup(s.company.id);
  }
});

test("Company-level staff receive live events from every outlet within 2 seconds", async () => {
  const s = await setup();
  const socket = connectSocket(await socketUrl, {
    auth: { token: s.owner }, transports: ["websocket"]
  });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.on("socket:ready", () => resolve());
      socket.on("connect_error", reject);
    });

    const item = await createOrderableItem(s, s.other.id, "Dosa", 60, 5);
    const received = new Promise<any>(resolve => {
      socket.once("order:created", resolve);
    });

    const response = await request(app).post("/api/v1/orders").set(auth(s.owner))
      .send({
        outletId: s.other.id,
        items: [{ clientMenuItemId: item.clientMenuItemId, quantity: 1 }]
      });

    assert.equal(response.status, 201, JSON.stringify(response.body));

    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("no event within 2s after order creation")), 2000);
    });

    assert.equal((await Promise.race([received, timeout])).outletId, s.other.id);
  } finally {
    socket.disconnect();
    await cleanup(s.company.id);
  }
});
test("Real order creation sends new-ticket only to its assigned kitchen station within 2 seconds", async () => {
  const s = await setup();
  const kitchenA = connectSocket(await socketUrl, {
    auth: { token: s.owner }, transports: ["websocket"]
  });
  const kitchenB = connectSocket(await socketUrl, {
    auth: { token: s.owner }, transports: ["websocket"]
  });

  const waitForReady = (socket: any) => new Promise<void>((resolve, reject) => {
    socket.once("socket:ready", resolve);
    socket.once("connect_error", reject);
  });

  const joinStation = (socket: any, stationId: string) =>
    new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("station join acknowledgement timed out")), 2000);
      socket.emit("station:join", { stationId }, (ack: any) => {
        clearTimeout(timer);
        resolve(ack);
      });
    });

  try {
    await Promise.all([waitForReady(kitchenA), waitForReady(kitchenB)]);

    const stationA = await prisma.station.create({
      data: { name: "Kitchen A", outletId: s.other.id, companyId: s.company.id }
    });
    const stationB = await prisma.station.create({
      data: { name: "Kitchen B", outletId: s.other.id, companyId: s.company.id }
    });

    const [joinedA, joinedB] = await Promise.all([
      joinStation(kitchenA, stationA.id),
      joinStation(kitchenB, stationB.id)
    ]);

    assert.equal(joinedA.success, true);
    assert.equal(joinedA.stationId, stationA.id);
    assert.equal(joinedB.success, true);
    assert.equal(joinedB.stationId, stationB.id);

    const item = await createOrderableItem(s, s.other.id, "Station Test Dosa", 60, 5);

    const inventory = await prisma.outletMenuItem.findFirstOrThrow({
      where: {
        outletId: s.other.id,
        menuItemId: item.operationalMenuItemId
      }
    });

    await prisma.outletMenuItem.update({
      where: { id: inventory.id },
      data: { assignedStationId: stationA.id }
    });

    const receivedByA = new Promise<any>(resolve => {
      kitchenA.once("new-ticket", resolve);
    });

    let receivedByB = false;
    kitchenB.once("new-ticket", () => {
      receivedByB = true;
    });

    const response = await request(app).post("/api/v1/orders").set(auth(s.owner))
      .send({
        outletId: s.other.id,
        items: [{ clientMenuItemId: item.clientMenuItemId, quantity: 1 }]
      });

    assert.equal(response.status, 201, JSON.stringify(response.body));

    const timeout = new Promise<never>((_, reject) => {
      setTimeout(
        () => reject(new Error("Station A did not receive new-ticket within 2 seconds after order creation")),
        2000
      );
    });

    const payload = await Promise.race([receivedByA, timeout]);

    assert.equal(payload.outletId, s.other.id);
    assert.equal(payload.stationId, stationA.id);
    assert.equal(payload.orderId, response.body.data.id);

    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(receivedByB, false, "Station B must not receive Station A's ticket");
  } finally {
    kitchenA.disconnect();
    kitchenB.disconnect();
    await cleanup(s.company.id);
  }
});
test("Menu edits and the older join-station event still reach screens", async () => {
  const s = await setup();
  const socket = connectSocket(await socketUrl, {
    auth: { token: s.manager }, transports: ["websocket"]
  });
  const next = (event: string) => new Promise<any>((resolve, reject) => {
    socket.once(event, resolve);
    setTimeout(() => reject(new Error(`no ${event} in 2s`)), 2000).unref();
  });
  try {
    await next("socket:ready");
    const station = await prisma.station.create({
      data: { name: "Tiffin", outletId: s.outlet.id, companyId: s.company.id }
    });
    const joined = next("station-joined");
    socket.emit("join-station", station.id);
    assert.equal((await joined).stationId, station.id);

    const item = await request(app).post("/api/v1/menu").set(auth(s.owner)).send({ name: "Poori", price: 45 });
    await request(app).post("/api/v1/inventory/assign").set(auth(s.owner))
      .send({ outletId: s.outlet.id, menuItemId: item.body.data.id, stockCount: 5 });
    await new Promise(resolve => setTimeout(resolve, 100));
    const changed = next("inventory:updated");
    await request(app).patch(`/api/v1/menu/${item.body.data.id}`).set(auth(s.owner)).send({ price: 55 });
    assert.equal((await changed).outletId, s.outlet.id);
  } finally {
    socket.disconnect();
    await cleanup(s.company.id);
  }
});

test("Client menu prices are saved per outlet and protected", async () => {
  const s = await setup();
  try {
    const item = await prisma.clientMenuItem.create({
      data: { companyId: s.company.id, sourceRow: 1, name: "Client Idli" }
    });
    const saved = await request(app).patch(`/api/v1/client-menu/${item.id}/outlets/${s.outlet.id}`)
      .set(auth(s.manager)).send({ price: 35, isAvailable: true });
    assert.equal(saved.status, 200, saved.body.message);
    const list = await request(app).get(`/api/v1/client-menu?outletId=${s.outlet.id}`).set(auth(s.manager));
    assert.equal(Number(list.body.data[0].outletPrices[0].price), 35);
    const denied = await request(app).get(`/api/v1/client-menu?outletId=${s.other.id}`).set(auth(s.manager));
    assert.equal(denied.status, 403);
  } finally {
    await cleanup(s.company.id);
  }
});

test("CSV parser handles quotes and requires a header", () => {
  assert.equal(parseCsv('name,price\r\n"Dosa, ""Ghee""",90\r\n')[0].name, 'Dosa, "Ghee"');
  assert.throws(() => parseCsv("a,b\n1,2"));
});

test("Menu import reports every row and is safe to repeat", { skip: !process.env.REDIS_URL }, async () => {
  const s = await setup();
  startImportWorker();
  try {
    const csv = "name,category,price,stock\nPongal,Tiffin,50,10\npongal,Tiffin,50,10\nBad,Tiffin,-1,5\n";
    const run = async () => {
      const start = await request(app).post("/api/v1/menu/import").set(auth(s.owner)).send({ csv, outletId: s.outlet.id });
      assert.equal(start.status, 202, start.body.message);
      for (let i = 0; i < 100; i++) {
        const status = await request(app).get(`/api/v1/menu/import/${start.body.data.jobId}`).set(auth(s.owner));
        if (status.body.data.state === "completed") return status.body.data;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error("Import did not finish");
    };
    const first = await run();
    assert.deepEqual(first.results.map((r: any) => r.status), ["created", "duplicate", "invalid"]);
    assert.equal(first.progress, 100);
    const second = await run();
    assert.equal(second.results[0].status, "skipped");
    assert.equal(await prisma.menuItem.count({ where: { companyId: s.company.id } }), 1);
  } finally {
    await stopImports();
    await cleanup(s.company.id);
  }
});
