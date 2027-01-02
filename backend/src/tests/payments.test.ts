import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import request from "supertest";
import app from "../app";
import { getBusinessDate } from "../services/inventory.service";
import { prisma } from "../lib/prisma";
import { GatewayPayment, PaymentGateway, sameSignature, setPaymentGateway } from "../services/razorpay.gateway";

const KEY_SECRET = "unit_test_key_secret";
const WEBHOOK_SECRET = "unit_test_webhook_secret";
process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;

const hmac = (secret: string, text: string) => createHmac("sha256", secret).update(text).digest("hex");

// Stands in for Razorpay's servers. Nothing here is reachable from the running app.
const payments = new Map<string, GatewayPayment>();
let ordersCreated = 0;
const fake: PaymentGateway = {
  keyId: "rzp_test_unit",
  createOrder: async () => {
    ordersCreated++;
    return { id: `order_${randomUUID().slice(0, 14)}` };
  },
  fetchPayment: async id => {
    const found = payments.get(id);
    if (!found) throw new Error("no such payment");
    return { ...found };
  },
  capturePayment: async id => {
    const found = payments.get(id)!;
    found.status = "captured";
    return { ...found };
  },
  verifyCheckout: (order, payment, signature) => sameSignature(KEY_SECRET, `${order}|${payment}`, signature)
};
test.beforeEach(() => setPaymentGateway(fake));
test.after(async () => {
  setPaymentGateway(undefined);
  await prisma.$disconnect();
});

/** What Checkout hands the browser after the customer pays. */
function pay(order: { razorpayOrderId: string; amountPaise: number }, status = "captured") {
  const id = `pay_${randomUUID().slice(0, 14)}`;
  payments.set(id, { id, order_id: order.razorpayOrderId, status, amount: order.amountPaise, currency: "INR", method: "upi" });
  return {
    razorpay_order_id: order.razorpayOrderId,
    razorpay_payment_id: id,
    razorpay_signature: hmac(KEY_SECRET, `${order.razorpayOrderId}|${id}`)
  };
}

function webhook(event: string, entity: Partial<GatewayPayment>, secret = WEBHOOK_SECRET) {
  const body = JSON.stringify({ event, payload: { payment: { entity } } });
  return request(app)
    .post("/api/v1/payments/webhook")
    .set("Content-Type", "application/json")
    .set("x-razorpay-signature", hmac(secret, body))
    .send(body);
}

async function fixture(dailyLimit: number | null = null) {
  const company = await prisma.company.create({ data: { name: `Pay Test ${randomUUID()}` } });
  const outlet = await prisma.outlet.create({ data: { name: "Pay Outlet", code: "PAY", companyId: company.id } });
  const email = `${randomUUID()}@test.local`;
  await prisma.staff.create({
    data: {
      name: "Owner", email, role: "OWNER", companyId: company.id,
      passwordHash: await bcrypt.hash("Secret@123", 4)
    }
  });
  const login = await request(app).post("/api/v1/auth/login").send({ companyId: company.id, email, password: "Secret@123" });
  const auth = { Authorization: `Bearer ${login.body.data.token}` };
  const event = await prisma.pongalEvent.create({
    data: {
      companyId: company.id, name: "Pay Event", slug: `pay-${randomUUID()}`, dailyLimit,
      eventDate: new Date("2099-01-14"), bookingOpenDate: new Date("2020-01-01"),
      bookingCloseDate: new Date("2099-01-13"), isActive: true
    }
  });
  const item = await prisma.pongalMenuItem.create({ data: { eventId: event.id, companyId: company.id, name: "Thali" } });
  await prisma.pongalOutletMenuItem.create({
    data: { eventId: event.id, companyId: company.id, outletId: outlet.id, menuItemId: item.id, price: 125.5, isAvailable: true }
  });
  const slots: { id: string }[] = [];
  for (const hour of ["03", "04"]) {
    slots.push(await prisma.pongalSlot.create({
      data: {
        eventId: event.id, companyId: company.id, outletId: outlet.id, capacity: 10, isActive: true,
        startsAt: new Date(`2099-01-14T${hour}:00:00Z`), endsAt: new Date(`2099-01-14T${hour}:30:00Z`)
      }
    }));
  }
  const base = `/api/v1/public/pongal/${event.slug}`;
  const book = (quantity = 2, slot = 0) => {
    const clientRequestId = randomUUID();
    return request(app).post(`${base}/bookings`).send({
      outletId: outlet.id, slotId: slots[slot].id, clientRequestId,
      customerName: "Customer", customerPhone: "9000000000", items: [{ menuItemId: item.id, quantity }]
    }).then(res => ({ res, id: res.body.data?.id as string, clientRequestId }));
  };
  const cleanup = async () => {
    await prisma.order.deleteMany({ where: { outlet: { companyId: company.id } } });
    await prisma.pongalBooking.deleteMany({ where: { companyId: company.id } });
    await prisma.pongalEvent.deleteMany({ where: { companyId: company.id } });
    await prisma.clientMenuItem.deleteMany({ where: { companyId: company.id } });
    await prisma.outletMenuItem.deleteMany({ where: { outletId: outlet.id } });
    await prisma.menuItem.deleteMany({ where: { companyId: company.id } });
    await prisma.company.delete({ where: { id: company.id } });
  };
  return { company, outlet, event, item, slots, auth, base, book, cleanup };
}

test("advance and balance are confirmed only after server-side verification", async () => {
  const f = await fixture();
  try {
    const booking = await f.book();
    const url = `${f.base}/bookings/${booking.id}`;
    const proof = { clientRequestId: booking.clientRequestId };
    const current = () => prisma.pongalBooking.findUniqueOrThrow({ where: { id: booking.id } });

    const stranger = await request(app).post(`${url}/payment`).send({ clientRequestId: randomUUID() });
    assert.equal(stranger.status, 404);
    const early = await request(app).post(`${url}/payment`).send({ ...proof, purpose: "balance" });
    assert.equal(early.status, 409);

    ordersCreated = 0;
    const [a, b] = await Promise.all([1, 2].map(() => request(app).post(`${url}/payment`).send(proof)));
    assert.equal(a.body.data.amountPaise, 12550);
    assert.equal(a.body.data.razorpayOrderId, b.body.data.razorpayOrderId);
    assert.equal(ordersCreated, 1);

    const good = pay(a.body.data);
    const forged = await request(app).post(`${url}/payment/verify`).send({ ...proof, ...good, razorpay_signature: "0".repeat(64) });
    assert.equal(forged.status, 400);
    const unpaid = pay(a.body.data, "failed");
    const refused = await request(app).post(`${url}/payment/verify`).send({ ...proof, ...unpaid });
    assert.equal(refused.status, 409);
    assert.equal((await current()).advancePaymentStatus, "PENDING");

    for (let attempt = 0; attempt < 2; attempt++) {
      const verified = await request(app).post(`${url}/payment/verify`).send({ ...proof, ...good });
      assert.deepEqual(verified.body.data, { status: "PAID", needsRefund: false, purpose: "PONGAL_ADVANCE" });
    }
    assert.equal((await current()).status, "CONFIRMED");
    assert.equal((await request(app).post(`${url}/payment`).send(proof)).status, 409);

    // Balance collected online from the counter screen.
    const start = await request(app).post(`/api/v1/payments/pongal/${booking.id}`).set(f.auth).send({ purpose: "balance" });
    const verified = await request(app).post("/api/v1/payments/verify").set(f.auth).send(pay(start.body.data, "authorized"));
    assert.equal(verified.body.data.status, "PAID", JSON.stringify(verified.body));
    assert.equal((await current()).balancePaymentStatus, "PAID");
  } finally {
    await f.cleanup();
  }
});

test("webhook needs a valid signature and settles a payment only once", async () => {
  const f = await fixture();
  try {
    const booking = await f.book();
    const start = await request(app)
      .post(`${f.base}/bookings/${booking.id}/payment`)
      .send({ clientRequestId: booking.clientRequestId });
    const order = start.body.data;
    const entity = { id: "pay_hook_" + booking.id, order_id: order.razorpayOrderId, amount: order.amountPaise, currency: "INR", status: "captured" };
    const payment = () => prisma.payment.findUniqueOrThrow({ where: { razorpayOrderId: order.razorpayOrderId } });

    assert.equal((await webhook("payment.captured", entity, "wrong")).status, 400);
    assert.equal((await webhook("payment.captured", { ...entity, amount: 100 })).body.data, "ignored");
    assert.equal((await webhook("payment.failed", { ...entity, status: "failed" })).status, 200);
    assert.equal((await payment()).status, "FAILED");

    assert.equal((await webhook("payment.captured", entity)).status, 200);
    assert.equal((await webhook("order.paid", entity)).status, 200);
    assert.equal((await payment()).status, "PAID");
    assert.equal((await payment()).needsRefund, false);
    const saved = await prisma.pongalBooking.findUniqueOrThrow({ where: { id: booking.id } });
    assert.equal(saved.status, "CONFIRMED");
  } finally {
    await f.cleanup();
  }
});

test("cancelling frees the places and flags money already taken", async () => {
  const f = await fixture();
  try {
    const paid = await f.book(2);
    const late = await f.book(3);
    const startFor = (b: { id: string; clientRequestId: string }) =>
      request(app).post(`${f.base}/bookings/${b.id}/payment`).send({ clientRequestId: b.clientRequestId });
    const paidOrder = (await startFor(paid)).body.data;
    const lateOrder = (await startFor(late)).body.data;
    await request(app).post(`${f.base}/bookings/${paid.id}/payment/verify`)
      .send({ clientRequestId: paid.clientRequestId, ...pay(paidOrder) });

    for (const id of [paid.id, paid.id, late.id]) {
      const res = await request(app).post(`/api/v1/pongal/admin/bookings/${id}/cancel`).set(f.auth);
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
    assert.equal((await prisma.pongalSlot.findUniqueOrThrow({ where: { id: f.slots[0].id } })).reservedQuantity, 0);
    assert.equal((await prisma.payment.findFirstOrThrow({ where: { pongalBookingId: paid.id } })).needsRefund, true);

    // Money that lands after the cancellation never revives the booking.
    const result = await request(app).post(`${f.base}/bookings/${late.id}/payment/verify`)
      .send({ clientRequestId: late.clientRequestId, ...pay(lateOrder) });
    assert.equal(result.body.data.needsRefund, true);
    const saved = await prisma.pongalBooking.findUniqueOrThrow({ where: { id: late.id } });
    assert.equal(saved.status, "CANCELLED");
    assert.equal(saved.advancePaymentStatus, "PENDING");
  } finally {
    await f.cleanup();
  }
});

test("daily limit applies across all slots of an outlet", async () => {
  const f = await fixture(5);
  try {
    const results = await Promise.all([f.book(3, 0), f.book(3, 1)]);
    assert.deepEqual(results.map(r => r.res.status).sort(), [201, 409]);
    assert.equal((await f.book(2, 1)).res.status, 201);
    assert.equal((await f.book(1, 0)).res.status, 409);

    const bad = await request(app).post(`${f.base}/bookings`).send({
      outletId: f.outlet.id, slotId: f.slots[0].id, clientRequestId: randomUUID(),
      customerName: "Customer", customerPhone: "12345", items: [{ menuItemId: f.item.id, quantity: 1 }]
    });
    assert.equal(bad.status, 400);

    const changed = await request(app).patch("/api/v1/pongal/admin/event").set(f.auth).send({ dailyLimit: "" });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal((await f.book(1, 0)).res.status, 201);
  } finally {
    await f.cleanup();
  }
});

test("orders carry server-side GST and can be paid online once", async () => {
  const f = await fixture();
  try {
    const menu = await prisma.menuItem.create({ data: { companyId: f.company.id, name: "Dosa", price: 80 } });
    await prisma.outletMenuItem.create({ data: { outletId: f.outlet.id, menuItemId: menu.id, stockCount: 5, businessDate: getBusinessDate() } });
    const client = await prisma.clientMenuItem.create({
      data: { companyId: f.company.id, sourceRow: 1, name: "Dosa", gstRate: "5", isActive: true, operationalMenuItemId: menu.id }
    });
    await prisma.clientOutletMenuPrice.create({
      data: { companyId: f.company.id, outletId: f.outlet.id, clientMenuItemId: client.id, price: 80, isAvailable: true }
    });
    const placed = await request(app).post("/api/v1/orders").set(f.auth)
      .send({ outletId: f.outlet.id, items: [{ clientMenuItemId: client.id, quantity: 2 }], paymentMode: "Cash" });
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    assert.equal(Number(placed.body.data.totalAmount), 160);
    assert.equal(Number(placed.body.data.gstAmount), 8);
    assert.equal(placed.body.data.paymentStatus, "UNPAID");

    const id = placed.body.data.id;
    const start = await request(app).post(`/api/v1/payments/orders/${id}`).set(f.auth);
    assert.equal(start.body.data.amountPaise, 16800);
    const verified = await request(app).post("/api/v1/payments/verify").set(f.auth).send(pay(start.body.data));
    assert.equal(verified.body.data.status, "PAID", JSON.stringify(verified.body));
    assert.equal((await request(app).post(`/api/v1/payments/orders/${id}`).set(f.auth)).status, 409);

    await request(app).post(`/api/v1/orders/${id}/cancel`).set(f.auth).expect(200);
    const order = await prisma.order.findUniqueOrThrow({ where: { id }, include: { payments: true } });
    assert.equal(order.paymentMode, "UPI");
    assert.equal(order.payments[0].needsRefund, true);
  } finally {
    await f.cleanup();
  }
});

test("without TEST keys, and with a live key, online payment stays off", async () => {
  const f = await fixture();
  const saved = { id: process.env.RAZORPAY_KEY_ID, secret: process.env.RAZORPAY_KEY_SECRET };
  try {
    setPaymentGateway(undefined);
    process.env.RAZORPAY_KEY_ID = "rzp_live_never";
    process.env.RAZORPAY_KEY_SECRET = "x";
    const booking = await f.book();
    const config = await request(app).get(`${f.base}/payment-config`);
    assert.deepEqual(config.body.data, { enabled: false, keyId: null });
    const start = await request(app).post(`${f.base}/bookings/${booking.id}/payment`)
      .send({ clientRequestId: booking.clientRequestId });
    assert.equal(start.status, 503);
  } finally {
    process.env.RAZORPAY_KEY_ID = saved.id ?? "";
    process.env.RAZORPAY_KEY_SECRET = saved.secret ?? "";
    await f.cleanup();
  }
});
