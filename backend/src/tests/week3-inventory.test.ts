/**
 * Week 3: sold-out status and daily limits are enforced across an outlet.
 */
import "dotenv/config";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import path from "node:path";
import request from "supertest";
import jwt from "jsonwebtoken";
import { io as connectSocket, type Socket } from "socket.io-client";

import app from "../app";
import { prisma } from "../lib/prisma";
import { initializeSocket } from "../lib/socket";
import { deductStock, getBusinessDate } from "../services/inventory.service";
import type { StaffRole } from "../generated/prisma/client";

const server = createServer(app);
const io = initializeSocket(server);
const socketUrl = new Promise<string>(resolve =>
  server.listen(0, () => resolve(`http://localhost:${(server.address() as any).port}`))
);
after(async () => {
  await new Promise<void>(done => io.close(() => done()));
  await prisma.$disconnect();
});

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function yesterday() {
  const date = getBusinessDate();
  date.setUTCDate(date.getUTCDate() - 1);
  return date;
}

/** One company with two outlets, their staff, and one menu item. */
async function fixture() {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const company = await prisma.company.create({ data: { name: `Week3 ${unique}` } });
  const companyId = company.id;
  const outletA = await prisma.outlet.create({ data: { name: "A", code: "A", companyId } });
  const outletB = await prisma.outlet.create({ data: { name: "B", code: "B", companyId } });

  async function staff(role: StaffRole, outletId: string | null) {
    const member = await prisma.staff.create({
      data: { name: role, email: `${role}-${Math.random()}@t.test`, role, companyId, outletId, passwordHash: "x" }
    });
    return {
      user: { id: member.id, companyId, outletId },
      token: jwt.sign({ companyId }, process.env.JWT_SECRET!, { subject: member.id, expiresIn: "10m" })
    };
  }

  const owner = await staff("OWNER", null);
  const till = await staff("CAPTAIN", outletA.id);
  const kitchen = await staff("KITCHEN", outletA.id);
  const tillB = await staff("CAPTAIN", outletB.id);

  // Orders are placed with the client menu entry that is mapped to the stock item.
  let menuRows = 0;
  const menuItem = async (name: string, price = "100.00") => {
    const item = await prisma.menuItem.create({ data: { companyId, name, price } });
    const entry = await prisma.clientMenuItem.create({
      data: {
        companyId, sourceRow: ++menuRows, name, isActive: true, operationalMenuItemId: item.id,
        outletPrices: { create: [outletA, outletB].map(o => ({ outletId: o.id, price, isAvailable: true })) }
      }
    });
    return { ...item, clientId: entry.id };
  };
  const item = await menuItem("Sweet Pongal");

  const stock = (data: Record<string, unknown> = {}, outletId = outletA.id, menuItemId = item.id) => {
    const values = {
      stockCount: 10, dailyLimit: null, dailySold: 0,
      businessDate: getBusinessDate(), isAvailable: true, ...data
    };
    return prisma.outletMenuItem.upsert({
      where: { outletId_menuItemId: { outletId, menuItemId } },
      create: { outletId, menuItemId, ...values },
      update: values
    });
  };

  const order = (quantity: number, options: { outletId?: string; token?: string; items?: unknown[] } = {}) =>
    request(app)
      .post("/api/v1/orders")
      .set(auth(options.token ?? till.token))
      .send({
        outletId: options.outletId ?? outletA.id,
        items: options.items ?? [{ clientMenuItemId: item.clientId, quantity }]
      });

  const patch = (inventoryId: string, body: object) =>
    request(app)
      .patch(`/api/v1/inventory/outlet/${outletA.id}/${inventoryId}`)
      .set(auth(owner.token))
      .send(body);

  const row = (id: string) => prisma.outletMenuItem.findUniqueOrThrow({ where: { id } });
  const orders = () => prisma.order.count({ where: { outlet: { companyId } } });

  const cleanup = async () => {
    await prisma.order.deleteMany({ where: { outlet: { companyId } } });
    await prisma.outletMenuItem.deleteMany({ where: { outlet: { companyId } } });
    await prisma.staff.deleteMany({ where: { companyId } });
    await prisma.company.delete({ where: { id: companyId } });
  };

  return { companyId, outletA, outletB, owner, till, kitchen, tillB, item, menuItem, stock, order, patch, row, orders, cleanup };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

function scenario(name: string, run: (f: Fixture) => Promise<void>) {
  test(name, async () => {
    const f = await fixture();
    try {
      await run(f);
    } finally {
      await f.cleanup();
    }
  });
}

/* ---------- Required Week 3 behaviour ---------- */

scenario("Last unit: two simultaneous orders, exactly one accepted (25 rounds)", async f => {
  for (let round = 1; round <= 25; round++) {
    const inventory = await f.stock({ stockCount: 1 });
    const replies = await Promise.all([f.order(1), f.order(1)]);
    assert.deepEqual(replies.map(r => r.status).sort(), [201, 409], `round ${round}`);
    const after = await f.row(inventory.id);
    assert.equal(after.stockCount, 0);
    assert.equal(after.dailySold, 1);
    assert.equal(after.isAvailable, false);
    assert.equal(await f.orders(), round);
  }
});

scenario("Zero stock is rejected and no order is stored", async f => {
  await f.stock({ stockCount: 0, isAvailable: false });
  const reply = await f.order(1);
  assert.equal(reply.status, 409);
  assert.equal(await f.orders(), 0);
});

scenario("Several units are deducted or rejected as a whole", async f => {
  const inventory = await f.stock({ stockCount: 5 });
  assert.equal((await f.order(3)).status, 201);
  assert.equal((await f.order(3)).status, 409);
  const lines = (a: number, b: number) =>
    [{ clientMenuItemId: f.item.clientId, quantity: a }, { clientMenuItemId: f.item.clientId, quantity: b }];
  assert.equal((await f.order(0, { items: lines(1, 2) })).status, 409);
  assert.equal((await f.row(inventory.id)).stockCount, 2);
  assert.equal((await f.order(0, { items: lines(1, 1) })).status, 201);
  assert.equal((await f.row(inventory.id)).stockCount, 0);
  for (const quantity of [0, -1, 1.5]) assert.equal((await f.order(quantity)).status, 400);
});

scenario("A reached daily limit rejects further orders", async f => {
  const inventory = await f.stock({ stockCount: 10, dailyLimit: 2 });
  assert.equal((await f.order(2)).status, 201);
  assert.equal((await f.order(1)).status, 409);
  const after = await f.row(inventory.id);
  assert.equal(after.stockCount, 8);
  assert.equal(after.dailySold, 2);
  assert.equal(after.isAvailable, false);
});

scenario("Simultaneous orders never exceed the remaining daily capacity (20 rounds)", async f => {
  for (let round = 1; round <= 20; round++) {
    const inventory = await f.stock({ stockCount: 100, dailyLimit: 5, dailySold: 4 });
    const replies = await Promise.all([f.order(1), f.order(1)]);
    assert.deepEqual(replies.map(r => r.status).sort(), [201, 409], `round ${round}`);
    assert.equal((await f.row(inventory.id)).dailySold, 5);
  }
  const inventory = await f.stock({ stockCount: 100, dailyLimit: 3 });
  const replies = await Promise.all(Array.from({ length: 10 }, () => f.order(1)));
  assert.equal(replies.filter(r => r.status === 201).length, 3);
  assert.equal(replies.filter(r => r.status === 409).length, 7);
  assert.equal((await f.row(inventory.id)).stockCount, 97);
});

scenario("Each outlet keeps its own stock and limits", async f => {
  const a = await f.stock({ stockCount: 1, dailyLimit: 1 });
  const b = await f.stock({ stockCount: 4, dailyLimit: 3 }, f.outletB.id);
  assert.equal((await f.order(1)).status, 201);
  assert.equal((await f.order(1)).status, 409);
  assert.equal((await f.row(b.id)).stockCount, 4);
  assert.equal((await f.order(3, { outletId: f.outletB.id, token: f.tillB.token })).status, 201);
  assert.equal((await f.row(b.id)).dailySold, 3);
  assert.equal((await f.row(a.id)).dailySold, 1);
  assert.equal((await f.order(1, { token: f.tillB.token })).status, 403);
});

scenario("A failed order leaves stock and daily count unchanged", async f => {
  const inventory = await f.stock({ stockCount: 5, dailyLimit: 5 });
  const empty = await f.menuItem("Vada");
  await f.stock({ stockCount: 0 }, f.outletA.id, empty.id);
  const soldOut = await f.order(0, {
    items: [{ clientMenuItemId: f.item.clientId, quantity: 2 }, { clientMenuItemId: empty.clientId, quantity: 1 }]
  });
  assert.equal(soldOut.status, 409);

  // The database itself refuses this order total, after stock was already taken.
  const costly = await f.menuItem("Overflow", "99999999.00");
  await f.stock({ stockCount: 5 }, f.outletA.id, costly.id);
  const broken = await f.order(0, {
    items: [{ clientMenuItemId: f.item.clientId, quantity: 2 }, { clientMenuItemId: costly.clientId, quantity: 2 }]
  });
  assert.equal(broken.status, 500);

  const after = await f.row(inventory.id);
  assert.equal(after.stockCount, 5);
  assert.equal(after.dailySold, 0);
  assert.equal(await f.orders(), 0);
});

scenario("A repeated request for the last unit returns the same order", async f => {
  const inventory = await f.stock({ stockCount: 1 });
  const send = () => request(app).post("/api/v1/orders").set(auth(f.till.token)).send({
    outletId: f.outletA.id, clientRequestId: "last-one",
    items: [{ clientMenuItemId: f.item.clientId, quantity: 1 }]
  });
  const replies = await Promise.all([send(), send()]);
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 201]);
  assert.equal(replies[0].body.data.id, replies[1].body.data.id);
  assert.equal((await f.row(inventory.id)).dailySold, 1);
});

scenario("Sold-out reaches every till and kitchen screen of the outlet only", async f => {
  const inventory = await f.stock({ stockCount: 1 });
  const url = await socketUrl;
  const sockets: Socket[] = [];
  const screen = async (token: string) => {
    const socket = connectSocket(url, { auth: { token }, transports: ["websocket"] });
    sockets.push(socket);
    const seen: any[] = [];
    socket.on("inventory:updated", payload => seen.push(payload));
    await new Promise<void>((resolve, reject) => {
      socket.on("socket:ready", () => resolve());
      socket.on("connect_error", reject);
    });
    return seen;
  };
  const list = async (token: string) => {
    const reply = await request(app).get(`/api/v1/inventory/outlet/${f.outletA.id}`).set(auth(token));
    assert.equal(reply.status, 200);
    return reply.body.data[0];
  };

  try {
    const [till, kitchen, owner, other] = [
      await screen(f.till.token), await screen(f.kitchen.token),
      await screen(f.owner.token), await screen(f.tillB.token)
    ];
    const reply = await f.order(1);
    assert.equal(reply.status, 201);
    await sleep(300);
    for (const seen of [till, kitchen, owner]) {
      assert.equal(seen.at(-1).items[0].isAvailable, false);
      assert.equal(seen.at(-1).items[0].stockCount, 0);
    }
    for (const token of [f.till.token, f.kitchen.token]) {
      assert.equal((await list(token)).isAvailable, false);
    }

    const cancelled = await request(app)
      .post(`/api/v1/orders/${reply.body.data.id}/cancel`).set(auth(f.owner.token));
    assert.equal(cancelled.status, 200);
    await sleep(300);
    assert.equal(till.at(-1).items[0].isAvailable, true);
    assert.equal(kitchen.at(-1).items[0].stockCount, 1);

    assert.equal((await f.patch(inventory.id, { isAvailable: false })).status, 200);
    await sleep(300);
    assert.equal(kitchen.at(-1).items[0].isAvailable, false);
    assert.equal((await list(f.kitchen.token)).isAvailable, false);
    assert.equal(other.length, 0);
  } finally {
    sockets.forEach(socket => socket.disconnect());
  }
});

/* ---------- Edge cases ---------- */

scenario("An item marked sold out by staff cannot be ordered", async f => {
  const inventory = await f.stock({ stockCount: 10 });
  await f.patch(inventory.id, { isAvailable: false });
  assert.equal((await f.order(1)).status, 409);
  const after = await f.row(inventory.id);
  assert.equal(after.isAvailable, false);
  assert.equal(after.stockCount, 10);
});

scenario("The first order of a new business day still obeys the daily limit", async f => {
  const inventory = await f.stock({
    stockCount: 10, dailyLimit: 2, dailySold: 2, businessDate: yesterday(), isAvailable: false
  });
  assert.equal((await f.order(3)).status, 409);
  assert.equal((await f.row(inventory.id)).stockCount, 10);
  assert.equal((await f.order(2)).status, 201);
  assert.equal((await f.row(inventory.id)).dailySold, 2);

  await f.stock({ stockCount: 10, dailyLimit: 0, businessDate: yesterday(), isAvailable: false });
  assert.equal((await f.order(1)).status, 409);
});

scenario("Restocking never cancels a sold-out mark by itself; Enable does", async f => {
  const inventory = await f.stock({ stockCount: 1 });
  assert.equal((await f.order(1)).status, 201);

  // Staff also switched it off, ran the count to zero, and restocked later.
  await f.patch(inventory.id, { isAvailable: false });
  assert.equal((await f.patch(inventory.id, { stockCount: 20 })).body.data.isAvailable, false);
  assert.equal((await f.order(1)).status, 409);

  assert.equal((await f.patch(inventory.id, { isAvailable: true })).body.data.isAvailable, true);
  assert.equal((await f.order(1)).status, 201);
});

scenario("Editing yesterday's row does not carry over its sold-out flag", async f => {
  const inventory = await f.stock({ stockCount: 5, businessDate: yesterday(), isAvailable: false });
  assert.equal((await f.patch(inventory.id, { stockCount: 8 })).body.data.isAvailable, true);
});

/** Holds an uncommitted change on a row while `during` starts, then commits. */
async function whileRowIsLocked<T>(
  change: (tx: any) => Promise<unknown>,
  during: () => Promise<T>
): Promise<T> {
  let release!: () => void;
  let locked!: () => void;
  const held = new Promise<void>(resolve => (release = resolve));
  const isLocked = new Promise<void>(resolve => (locked = resolve));
  const holder = prisma.$transaction(async tx => {
    await change(tx);
    locked();
    await held;
  }, { timeout: 15_000 });

  await isLocked;
  const other = during();
  await sleep(400);
  release();
  await holder;
  return other;
}

scenario("A stock edit made during an order keeps the daily count", async f => {
  const inventory = await f.stock({ stockCount: 10, dailyLimit: 5 });
  const reply = await whileRowIsLocked(
    tx => deductStock(tx, inventory.id, 1),
    async () => await f.patch(inventory.id, { isAvailable: true })
  );
  assert.equal(reply.status, 200);
  const after = await f.row(inventory.id);
  assert.equal(after.dailySold, 1);
  assert.equal(after.stockCount, 9);
});

scenario("Re-assigning an item during an order keeps the daily count", async f => {
  const inventory = await f.stock({ stockCount: 10, dailyLimit: 5 });
  const reply = await whileRowIsLocked(
    tx => deductStock(tx, inventory.id, 1),
    async () => await request(app).post("/api/v1/inventory/assign").set(auth(f.owner.token))
      .send({ outletId: f.outletA.id, menuItemId: f.item.id, stockCount: 50 })
  );
  assert.equal(reply.status, 200);
  assert.equal((await f.row(inventory.id)).dailySold, 1);
});

scenario("An order that collides with a stock change is retried, not failed", async f => {
  const inventory = await f.stock({ stockCount: 10 });
  const reply = await whileRowIsLocked(
    tx => tx.outletMenuItem.update({ where: { id: inventory.id }, data: { stockCount: 20 } }),
    async () => await f.order(1)
  );
  assert.equal(reply.status, 201);
  assert.equal((await f.row(inventory.id)).stockCount, 19);
});

scenario("A saved order is reported as saved even if the screen update fails", async f => {
  const inventory = await f.stock({ stockCount: 5 });
  const delegate = prisma.outletMenuItem as any;
  const real = delegate.findMany;
  delegate.findMany = async () => { throw new Error("database blip after saving"); };
  try {
    const created = await f.order(1);
    assert.equal(created.status, 201);
    const cancelled = await request(app)
      .post(`/api/v1/orders/${created.body.data.id}/cancel`).set(auth(f.owner.token));
    assert.equal(cancelled.status, 200);
  } finally {
    delegate.findMany = real;
  }
  assert.equal((await f.row(inventory.id)).stockCount, 5);
});

/* ---------- Two server instances ---------- */

async function startWorker(): Promise<ChildProcess> {
  const worker = fork(path.join(__dirname, "helpers", "order-worker.ts"), [], {
    execArgv: ["--import", "tsx"]
  });
  await new Promise<void>((resolve, reject) => {
    worker.once("message", () => resolve());
    worker.once("exit", code => reject(new Error(`worker exited: ${code}`)));
  });
  return worker;
}

const ask = (worker: ChildProcess, message: object) =>
  new Promise<any>(resolve => {
    worker.once("message", resolve);
    worker.send(message);
  });

scenario("Two server instances cannot oversell, and reject cleanly (20 rounds)", async f => {
  const workers = await Promise.all([startWorker(), startWorker()]);
  const input = { outletId: f.outletA.id, items: [{ clientMenuItemId: f.item.clientId, quantity: 1 }] };
  const race = () => Promise.all(workers.map(worker => ask(worker, { input, user: f.till.user })));
  try {
    for (let round = 1; round <= 20; round++) {
      const inventory = await f.stock({ stockCount: 1 });
      const results = await race();
      assert.equal(results.filter(r => r.ok).length, 1, `round ${round}: ${JSON.stringify(results)}`);
      assert.equal(results.find(r => !r.ok).name, "StockUnavailableError", JSON.stringify(results));
      assert.equal((await f.row(inventory.id)).stockCount, 0);
    }
    for (let round = 1; round <= 20; round++) {
      const inventory = await f.stock({ stockCount: 2 });
      const results = await race();
      assert.deepEqual(results.map(r => r.ok), [true, true], `round ${round}: ${JSON.stringify(results)}`);
      assert.equal((await f.row(inventory.id)).stockCount, 0);
    }
  } finally {
    workers.forEach(worker => worker.send("stop"));
  }
});

scenario("Two instances with the same items in opposite order never deadlock", async f => {
  const deadlocks = async () => {
    await sleep(1200); // PostgreSQL publishes its counters with a short delay
    const rows = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT deadlocks::int AS count FROM pg_stat_database WHERE datname = current_database()`;
    return rows[0].count;
  };
  const second = await f.menuItem("Vada");
  await f.stock({ stockCount: 1000 });
  await f.stock({ stockCount: 1000 }, f.outletA.id, second.id);
  const lines = [{ clientMenuItemId: f.item.clientId, quantity: 1 }, { clientMenuItemId: second.clientId, quantity: 1 }];
  const carts = [lines, [...lines].reverse()];

  const workers = await Promise.all([startWorker(), startWorker()]);
  const before = await deadlocks();
  try {
    for (let round = 1; round <= 30; round++) {
      const results = await Promise.all(workers.map((worker, i) =>
        ask(worker, { input: { outletId: f.outletA.id, items: carts[i] }, user: f.till.user })));
      assert.deepEqual(results.map(r => r.ok), [true, true], `round ${round}: ${JSON.stringify(results)}`);
    }
  } finally {
    workers.forEach(worker => worker.send("stop"));
  }
  assert.equal(await deadlocks(), before, "the database detected deadlocks");
});
