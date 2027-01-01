
import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../lib/prisma";
import { createOrder } from "../services/order.service";
import { getBusinessDate } from "../services/inventory.service";
import { StaffRole } from "../generated/prisma/client";

let companyId = "";
let outletId = "";
let staffId = "";

let concurrencyMenuId = "";
let resetMenuId = "";

let concurrencyClientMenuId = "";
let resetClientMenuId = "";

let concurrencyInventoryId = "";
let resetInventoryId = "";

const user = {
  id: "",
  companyId: "",
  outletId: ""
};

before(async () => {
  const company = await prisma.company.create({
    data: {
      name: "Concurrency Test " + Date.now()
    }
  });

  companyId = company.id;

  const outlet = await prisma.outlet.create({
    data: {
      name: "Concurrency Outlet",
      code: "CT-" + Date.now(),
      companyId
    }
  });

  outletId = outlet.id;

  const staff = await prisma.staff.create({
    data: {
      name: "Concurrency Tester",
      email: "concurrency-" + Date.now() + "@example.com",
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

  const concurrencyMenu = await prisma.menuItem.create({
    data: {
      companyId,
      name: "Concurrency Test Item",
      price: "100.00"
    }
  });

  concurrencyMenuId = concurrencyMenu.id;

  const resetMenu = await prisma.menuItem.create({
    data: {
      companyId,
      name: "Daily Reset Test Item",
      price: "150.00"
    }
  });

  resetMenuId = resetMenu.id;

  const concurrencyClientMenu =
    await prisma.clientMenuItem.create({
      data: {
        companyId,
        sourceRow: 1,
        clientItemCode: "CONC-001",
        name: "Concurrency Test Item",
        isActive: true,
        operationalMenuItemId: concurrencyMenuId
      }
    });

  concurrencyClientMenuId = concurrencyClientMenu.id;

  await prisma.clientOutletMenuPrice.create({
    data: {
      outletId,
      clientMenuItemId: concurrencyClientMenuId,
      companyId,
      price: "100.00",
      isAvailable: true
    }
  });

  const resetClientMenu =
    await prisma.clientMenuItem.create({
      data: {
        companyId,
        sourceRow: 2,
        clientItemCode: "RESET-001",
        name: "Daily Reset Test Item",
        isActive: true,
        operationalMenuItemId: resetMenuId
      }
    });

  resetClientMenuId = resetClientMenu.id;

  await prisma.clientOutletMenuPrice.create({
    data: {
      outletId,
      clientMenuItemId: resetClientMenuId,
      companyId,
      price: "150.00",
      isAvailable: true
    }
  });

  const today = getBusinessDate();
  const yesterday = new Date(today);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);

  const concurrencyInventory =
    await prisma.outletMenuItem.create({
      data: {
        outletId,
        menuItemId: concurrencyMenuId,
        stockCount: 1,
        dailySold: 0,
        dailyLimit: null,
        businessDate: today,
        isAvailable: true
      }
    });

  concurrencyInventoryId = concurrencyInventory.id;

  const resetInventory =
    await prisma.outletMenuItem.create({
      data: {
        outletId,
        menuItemId: resetMenuId,
        stockCount: 5,
        dailyLimit: 2,
        dailySold: 2,
        businessDate: yesterday,
        isAvailable: false
      }
    });

  resetInventoryId = resetInventory.id;
});

after(async () => {
  if (outletId) {
    await prisma.order.deleteMany({
      where: { outletId }
    });

    await prisma.clientOutletMenuPrice.deleteMany({
      where: { outletId }
    });

    await prisma.outletMenuItem.deleteMany({
      where: { outletId }
    });
  }

  if (companyId) {
    await prisma.clientMenuItem.deleteMany({
      where: { companyId }
    });

    await prisma.menuItem.deleteMany({
      where: { companyId }
    });

    await prisma.staff.deleteMany({
      where: { companyId }
    });

    await prisma.outlet.deleteMany({
      where: { companyId }
    });

    await prisma.company.deleteMany({
      where: { id: companyId }
    });
  }

  await prisma.$disconnect();
});

test("Two simultaneous orders cannot oversell stock of 1", async () => {
  const results = await Promise.allSettled([
    createOrder({
      outletId,
      items: [{
        clientMenuItemId: concurrencyClientMenuId,
        quantity: 1
      }]
    }, user),

    createOrder({
      outletId,
      items: [{
        clientMenuItemId: concurrencyClientMenuId,
        quantity: 1
      }]
    }, user)
  ]);

  const successful = results.filter(
    result => result.status === "fulfilled"
  );

  const failed = results.filter(
    result => result.status === "rejected"
  );

  assert.equal(successful.length, 1);
  assert.equal(failed.length, 1);

  const inventory = await prisma.outletMenuItem.findUniqueOrThrow({
    where: { id: concurrencyInventoryId }
  });

  assert.equal(inventory.stockCount, 0);
  assert.equal(inventory.dailySold, 1);
  assert.equal(inventory.isAvailable, false);
});

test("Previous business day sold-out item becomes orderable after reset", async () => {
  const beforeOrder = await prisma.outletMenuItem.findUniqueOrThrow({
    where: { id: resetInventoryId }
  });

  assert.equal(beforeOrder.isAvailable, false);

  const order = await createOrder({
    outletId,
    items: [{
      clientMenuItemId: resetClientMenuId,
      quantity: 1
    }]
  }, user);

  assert.ok(order.id);

  const inventory = await prisma.outletMenuItem.findUniqueOrThrow({
    where: { id: resetInventoryId }
  });

  assert.equal(inventory.stockCount, 4);
  assert.equal(inventory.dailySold, 1);
  assert.equal(inventory.isAvailable, true);

  assert.equal(
    inventory.businessDate.getTime(),
    getBusinessDate().getTime()
  );
});

test("Daily limit prevents orders beyond the configured sales limit", async () => {
  const beforeOrder = await prisma.outletMenuItem.findUniqueOrThrow({
    where: { id: resetInventoryId }
  });

  assert.equal(beforeOrder.dailyLimit, 2);
  assert.equal(beforeOrder.dailySold, 1);
  assert.equal(beforeOrder.stockCount, 4);

  // This order reaches the daily limit.
  const order = await createOrder({
    outletId,
    items: [{
      clientMenuItemId: resetClientMenuId,
      quantity: 1
    }]
  }, user);

  assert.ok(order.id);

  const atLimit = await prisma.outletMenuItem.findUniqueOrThrow({
    where: { id: resetInventoryId }
  });

  assert.equal(atLimit.dailySold, 2);
  assert.equal(atLimit.stockCount, 3);
  assert.equal(atLimit.isAvailable, false);

  // An additional order must be rejected.
  await assert.rejects(
    createOrder({
      outletId,
      items: [{
        clientMenuItemId: resetClientMenuId,
        quantity: 1
      }]
    }, user)
  );

  const afterRejectedOrder =
    await prisma.outletMenuItem.findUniqueOrThrow({
      where: { id: resetInventoryId }
    });

  assert.equal(afterRejectedOrder.dailySold, 2);
  assert.equal(afterRejectedOrder.stockCount, 3);
  assert.equal(afterRejectedOrder.isAvailable, false);
});
