import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma";
import { createOrder } from "../services/order.service";
import { getBusinessDate } from "../services/inventory.service";
import { StaffRole } from "../generated/prisma/client";

let companyId = "";
let outletId = "";
let staffId = "";
let stationId = "";
let menuItemId = "";
let clientMenuItemId = "";
let inventoryId = "";
let token = "";

const user = {
  id: "",
  companyId: "",
  outletId: ""
};

before(async () => {
  const company = await prisma.company.create({
    data: {
      name: "Order API Test " + Date.now()
    }
  });

  companyId = company.id;

  const outlet = await prisma.outlet.create({
    data: {
      name: "Order API Outlet",
      code: "OA-" + Date.now(),
      companyId
    }
  });

  outletId = outlet.id;

  const staff = await prisma.staff.create({
    data: {
      name: "Order API Tester",
      email: "order-api-" + Date.now() + "@example.com",
      passwordHash: "test-password",
      role: StaffRole.OWNER,
      companyId,
      outletId
    }
  });

  staffId = staff.id;

  Object.assign(user, {
    id: staffId,
    companyId,
    outletId
  });

  const station = await prisma.station.create({
    data: {
      name: "Test Kitchen",
      outletId,
      companyId
    }
  });

  stationId = station.id;

  const menu = await prisma.menuItem.create({
    data: {
      companyId,
      name: "Order API Test Item",
      price: "50.00"
    }
  });

  menuItemId = menu.id;
    const clientMenu = await prisma.clientMenuItem.create({
    data: {
      companyId,
      sourceRow: 1,
      clientItemCode: "TEST-001",
      name: "Order API Test Item",
      isActive: true,
      operationalMenuItemId: menuItemId
    }
  });

  clientMenuItemId = clientMenu.id;

  await prisma.clientOutletMenuPrice.create({
    data: {
      outletId,
      clientMenuItemId,
      companyId,
      price: "50.00",
      isAvailable: true
    }
  });

  const inventory = await prisma.outletMenuItem.create({
    data: {
      outletId,
      menuItemId,
      assignedStationId: stationId,
      stockCount: 10,
      dailySold: 0,
      dailyLimit: null,
      businessDate: getBusinessDate(),
      isAvailable: true
    }
  });

  inventoryId = inventory.id;

  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is required");

  token = jwt.sign(
    { companyId },
    secret,
    {
      subject: staffId,
      expiresIn: "1h"
    }
  );
});
after(async () => {
  if (outletId) {
    await prisma.order.deleteMany({ where: { outletId } });
    await prisma.outletMenuItem.deleteMany({ where: { outletId } });
    await prisma.station.deleteMany({ where: { outletId } });

    await prisma.clientOutletMenuPrice.deleteMany({
      where: { outletId }
    });
  }

  if (companyId) {
    await prisma.clientMenuItem.deleteMany({
      where: { companyId }
    });

    await prisma.menuItem.deleteMany({ where: { companyId } });
    await prisma.staff.deleteMany({ where: { companyId } });
    await prisma.outlet.deleteMany({ where: { companyId } });
    await prisma.company.deleteMany({ where: { id: companyId } });
  }

  await prisma.$disconnect();
});

test("Till listing, kitchen queue, status lifecycle and safe cancellation", async () => {
  // Create an order for Till and Kitchen API tests.
  const firstOrder = await createOrder({
    outletId,
    items: [{ clientMenuItemId, quantity: 2 }]
  }, user);

  const headers = {
    Authorization: "Bearer " + token
  };

  const listing = await request((await import("../app")).default)
    .get("/api/v1/orders/outlet/" + outletId)
    .set(headers);

  assert.equal(listing.status, 200);
  assert.ok(listing.body.data.some((item: any) => item.id === firstOrder.id));

  const queue = await request((await import("../app")).default)
    .get("/api/v1/orders/kitchen/" + outletId + "/" + stationId)
    .set(headers);

  assert.equal(queue.status, 200);
  assert.ok(queue.body.data.some((item: any) => item.id === firstOrder.id));

  const app = (await import("../app")).default;

  for (const status of ["ACCEPTED", "PREPARING", "READY", "SERVED"]) {
    const response = await request(app)
      .patch("/api/v1/orders/" + firstOrder.id + "/status")
      .set(headers)
      .send({ status });

    assert.equal(response.status, 200, "Status transition to " + status);
    assert.equal(response.body.data.status, status);
  }

  const invalidCancel = await request(app)
    .post("/api/v1/orders/" + firstOrder.id + "/cancel")
    .set(headers);

  assert.equal(invalidCancel.status, 409);

  // Create another order and send two cancellation requests together.
  const secondOrder = await createOrder({
    outletId,
    items: [{ clientMenuItemId, quantity: 2 }]
  }, user);

  const cancellations = await Promise.all([
    request(app)
      .post("/api/v1/orders/" + secondOrder.id + "/cancel")
      .set(headers),

    request(app)
      .post("/api/v1/orders/" + secondOrder.id + "/cancel")
      .set(headers)
  ]);

  const successCount = cancellations.filter(
    response => response.status === 200
  ).length;

  const conflictCount = cancellations.filter(
    response => response.status === 409
  ).length;

  assert.equal(successCount, 1);
  assert.equal(conflictCount, 1);

  const cancelled = await prisma.order.findUniqueOrThrow({
    where: { id: secondOrder.id }
  });

  assert.equal(cancelled.status, "CANCELLED");

  const inventory = await prisma.outletMenuItem.findUniqueOrThrow({
    where: { id: inventoryId }
  });

  // First order consumed 2; second consumed 2 and restored exactly 2.
  assert.equal(inventory.stockCount, 8);
  assert.equal(inventory.dailySold, 2);
});
