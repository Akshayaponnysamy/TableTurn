/** Pongal advance booking: capacity, money, access and the customer API. */
import "dotenv/config";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import jwt from "jsonwebtoken";

import app from "../app";
import { prisma } from "../lib/prisma";
import { indiaNow } from "../services/pongal.service";
import type { StaffRole } from "../generated/prisma/client";

after(() => prisma.$disconnect());

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const day = (offset: number) => {
  const date = new Date(`${indiaNow().date}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const collection = day(5);

async function fixture() {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const company = await prisma.company.create({ data: { name: `Pongal ${unique}` } });
  const companyId = company.id;
  const outletA = await prisma.outlet.create({ data: { name: "A", code: "A", companyId } });
  const outletB = await prisma.outlet.create({ data: { name: "B", code: "B", companyId } });

  async function staff(role: StaffRole, outletId: string | null = null) {
    const member = await prisma.staff.create({
      data: { name: role, email: `${role}-${Math.random()}@t.test`, role, companyId, outletId, passwordHash: "x" }
    });
    return jwt.sign({ companyId }, process.env.JWT_SECRET!, { subject: member.id, expiresIn: "10m" });
  }
  const owner = await staff("OWNER");
  const captain = await staff("CAPTAIN", outletA.id);
  const kitchen = await staff("KITCHEN", outletA.id);
  const cashier = await staff("CASHIER", outletA.id);

  const settings = (changes: object = {}) =>
    request(app).patch("/api/v1/pongal/settings").set(auth(owner)).send(changes);

  const ready = async (changes: object = {}) => {
    const reply = await settings({
      thaliPrice: 250, advancePercent: 40, slotLimit: 10, dailyLimit: 30,
      outletIds: [outletA.id, outletB.id], collectionDates: [collection],
      bookingOpenDate: day(-1), bookingCloseDate: day(3), ...changes
    });
    assert.equal(reply.status, 200, reply.body.message);
  };

  let phone = 0;
  const booking = (body: object = {}) => ({
    outletId: outletA.id, customerName: "Meena", phone: `98765${String(++phone).padStart(5, "0")}`,
    quantity: 1, date: collection, slot: "09:00", ...body
  });
  const book = (body: object = {}, token = owner) =>
    request(app).post("/api/v1/pongal/bookings").set(auth(token)).send(booking(body));

  const booked = async (slot: string, outletId = outletA.id) =>
    (await prisma.pongalCapacity.findUnique({
      where: { outletId_collectionDate_slot: { outletId, collectionDate: collection, slot } }
    }))?.booked ?? 0;

  const cleanup = async () => {
    await prisma.pongalBooking.deleteMany({ where: { companyId } });
    await prisma.staff.deleteMany({ where: { companyId } });
    await prisma.company.delete({ where: { id: companyId } });
  };

  return { companyId, outletA, outletB, owner, captain, kitchen, cashier, settings, ready, booking, book, booked, cleanup };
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

scenario("No booking until the client's values are entered", async f => {
  const before = await f.book();
  assert.equal(before.status, 409);
  assert.match(before.body.message, /price.*advance.*slot.*daily/);

  await f.ready({ outletIds: [f.outletB.id] });
  assert.match((await f.book()).body.message, /not taking/);
  await f.ready({ bookingOpenDate: day(1) });
  assert.match((await f.book()).body.message, /opens on/);
  assert.equal(await prisma.pongalBooking.count({ where: { companyId: f.companyId } }), 0);
});

scenario("Amounts come from the server and input is validated", async f => {
  await f.ready();
  const reply = await f.book({ quantity: 3, totalAmount: 1, unitPrice: 1 });
  assert.equal(reply.status, 201);
  assert.equal(Number(reply.body.data.totalAmount), 750);
  assert.equal(Number(reply.body.data.advanceAmount), 300);
  assert.match(reply.body.data.token, /^PGL-[A-Z2-9]{6}$/);

  for (const bad of [{ quantity: 0 }, { quantity: 1.5 }, { quantity: 101 }, { phone: "123" },
    { customerName: " " }, { slot: "03:00" }, { date: day(9) }]) {
    assert.equal((await f.book(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await f.book({ outletId: "nope" })).status, 404);
  assert.equal((await f.settings({ advancePercent: 101 })).status, 400);
  assert.equal((await f.settings({ outletIds: ["someone-else"] })).status, 400);
});

scenario("Last place in a slot: two bookings at once, one accepted (20 rounds)", async f => {
  await f.ready({ slotLimit: 1, dailyLimit: 1000 });
  const slots = Array.from({ length: 13 }, (_, i) => `${String(i + 8).padStart(2, "0")}:00`);
  for (let round = 0; round < 20; round++) {
    const where = { outletId: round < 13 ? f.outletA.id : f.outletB.id, slot: slots[round % 13] };
    const replies = await Promise.all([f.book(where), f.book(where)]);
    assert.deepEqual(replies.map(r => r.status).sort(), [201, 409], `round ${round}`);
    assert.equal(await f.booked(where.slot, where.outletId), 1);
  }
});

scenario("The daily limit holds across slots, per outlet", async f => {
  await f.ready({ slotLimit: 5, dailyLimit: 6 });
  const slots = ["08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00"];
  const replies = await Promise.all(slots.map(slot => f.book({ slot, quantity: 2 })));
  assert.equal(replies.filter(r => r.status === 201).length, 3);
  assert.equal(await f.booked("DAY"), 6);
  const total = await prisma.pongalCapacity.aggregate({
    where: { outletId: f.outletA.id, slot: { not: "DAY" } }, _sum: { booked: true }
  });
  assert.equal(total._sum.booked, 6, "a refused booking must not keep a slot place");
  assert.equal((await f.book({ outletId: f.outletB.id, quantity: 5 })).status, 201);
});

scenario("Cancelling gives places back exactly once", async f => {
  await f.ready({ slotLimit: 2 });
  const { id } = (await f.book({ quantity: 2 })).body.data;
  assert.equal((await f.book()).status, 409);
  const cancel = () => request(app).post(`/api/v1/pongal/bookings/${id}/cancel`).set(auth(f.owner));
  const replies = await Promise.all([cancel(), cancel(), cancel()]);
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 409, 409]);
  assert.equal(await f.booked("09:00"), 0);
  assert.equal(await f.booked("DAY"), 0);
  assert.equal((await f.book({ quantity: 2 })).status, 201);
});

scenario("A repeated request makes one booking", async f => {
  await f.ready({ slotLimit: 1 });
  const body = f.booking({ clientRequestId: "same" });
  const send = () => request(app).post("/api/v1/pongal/bookings").set(auth(f.owner)).send(body);
  const replies = await Promise.all([send(), send(), send()]);
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 200, 201]);
  assert.equal(new Set(replies.map(r => r.body.data.id)).size, 1);
  assert.equal(await f.booked("09:00"), 1);
  const stranger = await request(app).post("/api/v1/pongal/bookings").set(auth(f.owner))
    .send({ ...body, phone: "9000000000" });
  assert.equal(stranger.status, 409);
});

scenario("Advance before balance, then the summary adds up", async f => {
  await f.ready();
  const { id } = (await f.book({ quantity: 2 })).body.data;
  const pay = (type: string) =>
    request(app).patch(`/api/v1/pongal/bookings/${id}/payment`).set(auth(f.cashier)).send({ type });
  assert.equal((await pay("balance")).status, 409);
  assert.equal((await pay("advance")).status, 200);
  assert.equal((await pay("advance")).status, 200);

  const summary = async (token: string) =>
    (await request(app).get("/api/v1/pongal/summary").set(auth(token))).body.data;
  const mid = await summary(f.owner);
  assert.equal(mid.thalis, 2);
  assert.equal(Number(mid.money.advanceReceived), 200);
  assert.equal(Number(mid.money.pendingBalance), 300);
  assert.equal((await pay("balance")).status, 200);
  assert.equal(Number((await summary(f.owner)).money.pendingBalance), 0);

  const forKitchen = await summary(f.kitchen);
  assert.equal(forKitchen.money, null);
  assert.deepEqual(forKitchen.slots, [{ date: collection, slot: "09:00", bookings: 1, thalis: 2 }]);
});

scenario("Roles and outlets are respected", async f => {
  await f.ready();
  const other = (await f.book({ outletId: f.outletB.id })).body.data;
  assert.equal((await f.book({ outletId: f.outletB.id }, f.captain)).status, 403);
  assert.equal((await f.book({}, f.captain)).status, 201);
  assert.equal((await f.book({}, f.kitchen)).status, 403);
  assert.equal((await request(app).get("/api/v1/pongal/bookings").set(auth(f.kitchen))).status, 403);
  assert.equal((await request(app).patch("/api/v1/pongal/settings").set(auth(f.captain))
    .send({ thaliPrice: 1 })).status, 403);

  const mine = (await request(app).get("/api/v1/pongal/bookings").set(auth(f.captain))).body.data;
  assert.deepEqual(mine.map((b: any) => b.outletId), [f.outletA.id]);
  assert.equal((await request(app).get(`/api/v1/pongal/bookings?outletId=${f.outletB.id}`)
    .set(auth(f.captain))).status, 403);
  assert.equal((await request(app).patch(`/api/v1/pongal/bookings/${other.id}/payment`)
    .set(auth(f.cashier)).send({ type: "advance" })).status, 403);

  const stranger = await fixture();
  try {
    assert.equal((await request(app).post(`/api/v1/pongal/bookings/${other.id}/cancel`)
      .set(auth(stranger.owner))).status, 404);
    assert.equal((await request(app).get("/api/v1/pongal/bookings").set(auth(stranger.owner)))
      .body.data.length, 0);
  } finally {
    await stranger.cleanup();
  }
});

scenario("Customer API: off by default, shows no private data, expires unpaid", async f => {
  await f.ready({ slotLimit: 1, unpaidExpiryMinutes: 15 });
  const base = `/api/v1/public/pongal/${f.companyId}`;
  assert.equal((await request(app).get(base)).status, 404);
  await f.settings({ onlineBookingEnabled: true });

  const info = (await request(app).get(base)).body.data;
  assert.deepEqual(info.outlets.map((o: any) => o.name), ["A", "B"]);

  const body = f.booking({ clientRequestId: "web-1" });
  const made = await request(app).post(`${base}/bookings`).send(body);
  assert.equal(made.status, 201);
  assert.equal(made.body.data.id, undefined);
  const { token } = made.body.data;
  assert.equal((await request(app).get(`${base}/bookings/${token}?phone=9999999999`)).status, 404);
  assert.equal((await request(app).get(`${base}/bookings/${token}?phone=${body.phone}`)).status, 200);
  assert.equal((await request(app).post(`${base}/bookings`)
    .send(f.booking({ clientRequestId: "web-2" }))).status, 409);

  // The advance never arrives.
  await prisma.pongalBooking.updateMany({
    where: { companyId: f.companyId }, data: { createdAt: new Date(Date.now() - 16 * 60_000) }
  });
  const free = (await request(app).get(`${base}/availability?outletId=${f.outletA.id}&date=${collection}`)).body.data;
  assert.equal(free.slots.find((s: any) => s.slot === "09:00").remaining, 1);
  assert.equal((await request(app).get(`${base}/bookings/${token}?phone=${body.phone}`)).body.data.status, "EXPIRED");
  assert.equal(await f.booked("DAY"), 0);
});

scenario("Order details are limited to the company", async f => {
  const item = await prisma.menuItem.create({ data: { companyId: f.companyId, name: "Vada", price: 10 } });
  await request(app).post("/api/v1/inventory/assign").set(auth(f.owner))
    .send({ outletId: f.outletA.id, menuItemId: item.id, stockCount: 5 });
  const order = (await request(app).post("/api/v1/orders").set(auth(f.owner))
    .send({ outletId: f.outletA.id, items: [{ menuItemId: item.id, quantity: 1 }] })).body.data;
  const seen = await request(app).get(`/api/v1/orders/${order.id}`).set(auth(f.captain));
  assert.equal(seen.status, 200);
  assert.equal(seen.body.data.items.length, 1);
  const stranger = await fixture();
  try {
    assert.equal((await request(app).get(`/api/v1/orders/${order.id}`).set(auth(stranger.owner))).status, 404);
  } finally {
    await stranger.cleanup();
  }
  await prisma.order.deleteMany({ where: { outletId: f.outletA.id } });
  await prisma.outletMenuItem.deleteMany({ where: { outletId: f.outletA.id } });
});

test("Ten wrong passwords pause further tries", async () => {
  const send = () => request(app).post("/api/v1/auth/login")
    .send({ companyId: "none", email: "guess@t.test", password: "wrong-password" });
  for (let i = 0; i < 10; i++) assert.equal((await send()).status, 401);
  assert.equal((await send()).status, 429);
});
