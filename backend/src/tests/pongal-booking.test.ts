import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import app from "../app";
import { prisma } from "../lib/prisma";

async function createFixture(capacity = 10, reservedQuantity = 0) {
  const company = await prisma.company.create({
    data: { name: `Pongal Test ${randomUUID()}` }
  });

  try {
    const outlet = await prisma.outlet.create({
      data: {
        name: "Pongal Test Outlet",
        code: "PGL",
        companyId: company.id
      }
    });

    const event = await prisma.pongalEvent.create({
      data: {
        companyId: company.id,
        name: "Pongal Automated Test",
        slug: `pongal-test-${randomUUID()}`,
        eventDate: new Date("2027-01-14T00:00:00.000Z"),
        bookingOpenDate: new Date("2026-12-29T00:00:00.000Z"),
        bookingCloseDate: new Date("2027-01-14T00:00:00.000Z"),
        isActive: true
      }
    });

    const menuItem = await prisma.pongalMenuItem.create({
      data: {
        eventId: event.id,
        companyId: company.id,
        name: "Test Pongal Thali",
        category: "Test"
      }
    });

    await prisma.pongalOutletMenuItem.create({
      data: {
        eventId: event.id,
        companyId: company.id,
        outletId: outlet.id,
        menuItemId: menuItem.id,
        price: 125.50,
        isAvailable: true
      }
    });

    const slot = await prisma.pongalSlot.create({
      data: {
        eventId: event.id,
        companyId: company.id,
        outletId: outlet.id,
        startsAt: new Date("2027-01-14T02:30:00.000Z"),
        endsAt: new Date("2027-01-14T03:00:00.000Z"),
        capacity,
        reservedQuantity,
        isActive: true
      }
    });

    return { company, outlet, event, menuItem, slot };
  } catch (error) {
    await prisma.company.delete({ where: { id: company.id } });
    throw error;
  }
}

async function cleanup(companyId: string, eventId: string) {
  await prisma.pongalBooking.deleteMany({ where: { eventId } });
  await prisma.pongalEvent.deleteMany({
    where: { id: eventId, companyId }
  });
  await prisma.company.deleteMany({ where: { id: companyId } });
}

test("Pongal booking calculates 50% advance and reuses duplicate requests", async () => {
  const f = await createFixture();

  try {
    const body = {
      outletId: f.outlet.id,
      slotId: f.slot.id,
      clientRequestId: "booking-idempotency-1",
      customerName: "Test Customer",
      customerPhone: "9000000000",
      items: [{ menuItemId: f.menuItem.id, quantity: 2 }]
    };

    const first = await request(app)
      .post(`/api/v1/public/pongal/${f.event.slug}/bookings`)
      .send(body);

    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.data.status, "PENDING_PAYMENT");
    assert.equal(first.body.data.advancePaymentStatus, "PENDING");
    assert.equal(Number(first.body.data.totalAmount), 251);
    assert.equal(Number(first.body.data.advanceAmount), 125.50);
    assert.equal(Number(first.body.data.balanceAmount), 125.50);
    assert.equal(first.body.data.outlet.name, f.outlet.name);
    assert.equal(first.body.data.outlet.code, f.outlet.code);
    assert.equal(
      new Date(first.body.data.slot.startsAt).toISOString(),
      f.slot.startsAt.toISOString()
    );
    assert.equal(
      new Date(first.body.data.slot.endsAt).toISOString(),
      f.slot.endsAt.toISOString()
    );

    const retry = await request(app)
      .post(`/api/v1/public/pongal/${f.event.slug}/bookings`)
      .send({ ...body, customerName: "Different Retry Name" });

    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.reused, true);
    assert.equal(retry.body.data.id, first.body.data.id);

    const [count, slot] = await Promise.all([
      prisma.pongalBooking.count({ where: { eventId: f.event.id } }),
      prisma.pongalSlot.findUniqueOrThrow({ where: { id: f.slot.id } })
    ]);

    assert.equal(count, 1);
    assert.equal(slot.reservedQuantity, 2);
  } finally {
    await cleanup(f.company.id, f.event.id);
  }
});

test("Concurrent Pongal bookings cannot exceed slot capacity", async () => {
  const f = await createFixture(2);

  try {
    const replies = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        request(app)
          .post(`/api/v1/public/pongal/${f.event.slug}/bookings`)
          .send({
            outletId: f.outlet.id,
            slotId: f.slot.id,
            clientRequestId: `capacity-request-${index}`,
            customerName: `Customer ${index}`,
            customerPhone: "9000000000",
            items: [{ menuItemId: f.menuItem.id, quantity: 1 }]
          })
      )
    );

    const statuses = replies.map(reply => reply.status);

    assert.equal(
      statuses.filter(status => status === 201).length,
      2,
      statuses.join(",")
    );

    assert.equal(
      statuses.filter(status => status === 409).length,
      4,
      statuses.join(",")
    );

    const slot = await prisma.pongalSlot.findUniqueOrThrow({
      where: { id: f.slot.id }
    });

    assert.equal(slot.reservedQuantity, 2);
  } finally {
    await cleanup(f.company.id, f.event.id);
  }
});

test("Public slots endpoint expires pending bookings and releases capacity", async () => {
  const f = await createFixture(10, 3);

  try {
    const booking = await prisma.pongalBooking.create({
      data: {
        eventId: f.event.id,
        companyId: f.company.id,
        outletId: f.outlet.id,
        slotId: f.slot.id,
        reference: `PGL-EXP-${randomUUID()}`,
        clientRequestId: `expiry-${randomUUID()}`,
        customerName: "Expiry Test Customer",
        customerPhone: "9000000000",
        totalAmount: 376.50,
        advanceAmount: 188.25,
        balanceAmount: 188.25,
        reservationExpiresAt: new Date(Date.now() - 60_000),
        items: {
          create: {
            menuItemId: f.menuItem.id,
            itemName: "Test Pongal Thali",
            quantity: 3,
            unitPrice: 125.50,
            lineTotal: 376.50
          }
        }
      }
    });

    const response = await request(app)
      .get(`/api/v1/public/pongal/${f.event.slug}/outlets/${f.outlet.id}/slots`);

    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.data.length, 1);
    assert.equal(response.body.data[0].reservedQuantity, 0);
    assert.equal(response.body.data[0].availableQuantity, 10);

    const updatedBooking = await prisma.pongalBooking.findUniqueOrThrow({
      where: { id: booking.id }
    });

    assert.equal(updatedBooking.status, "EXPIRED");

    const updatedSlot = await prisma.pongalSlot.findUniqueOrThrow({
      where: { id: f.slot.id }
    });

    assert.equal(updatedSlot.reservedQuantity, 0);
  } finally {
    await cleanup(f.company.id, f.event.id);
  }
});

test("Creating a booking expires old reservations and releases capacity", async () => {
  const f = await createFixture(10, 3);

  try {
    const expiredBooking = await prisma.pongalBooking.create({
      data: {
        eventId: f.event.id,
        companyId: f.company.id,
        outletId: f.outlet.id,
        slotId: f.slot.id,
        reference: `PGL-EXP-${randomUUID()}`,
        clientRequestId: `expiry-${randomUUID()}`,
        customerName: "Expired Test Customer",
        customerPhone: "9000000000",
        totalAmount: 376.50,
        advanceAmount: 188.25,
        balanceAmount: 188.25,
        reservationExpiresAt: new Date(Date.now() - 60_000),
        items: {
          create: {
            menuItemId: f.menuItem.id,
            itemName: "Test Pongal Thali",
            quantity: 3,
            unitPrice: 125.50,
            lineTotal: 376.50
          }
        }
      }
    });

    const response = await request(app)
      .post(`/api/v1/public/pongal/${f.event.slug}/bookings`)
      .send({
        outletId: f.outlet.id,
        slotId: f.slot.id,
        clientRequestId: `new-booking-${randomUUID()}`,
        customerName: "New Test Customer",
        customerPhone: "9111111111",
        items: [{ menuItemId: f.menuItem.id, quantity: 2 }]
      });

    assert.equal(response.status, 201, JSON.stringify(response.body));

    const [updatedBooking, slot] = await Promise.all([
      prisma.pongalBooking.findUniqueOrThrow({
        where: { id: expiredBooking.id }
      }),
      prisma.pongalSlot.findUniqueOrThrow({
        where: { id: f.slot.id }
      })
    ]);

    assert.equal(updatedBooking.status, "EXPIRED");
    assert.equal(slot.reservedQuantity, 2);
  } finally {
    await cleanup(f.company.id, f.event.id);
  }
});
test("Public Pongal customer endpoints return event, outlet, menu and slots", async () => {
  const f = await createFixture();

  try {
    const eventResponse = await request(app)
      .get(`/api/v1/public/pongal/${f.event.slug}`);

    assert.equal(eventResponse.status, 200, JSON.stringify(eventResponse.body));
    assert.equal(eventResponse.body.data.slug, f.event.slug);

    const outletsResponse = await request(app)
      .get(`/api/v1/public/pongal/${f.event.slug}/outlets`);

    assert.equal(outletsResponse.status, 200, JSON.stringify(outletsResponse.body));
    assert.equal(outletsResponse.body.data.length, 1);
    assert.equal(outletsResponse.body.data[0].id, f.outlet.id);

    const menuResponse = await request(app)
      .get(`/api/v1/public/pongal/${f.event.slug}/outlets/${f.outlet.id}/menu`);

    assert.equal(menuResponse.status, 200, JSON.stringify(menuResponse.body));
    assert.equal(menuResponse.body.data.length, 1);
    assert.equal(menuResponse.body.data[0].id, f.menuItem.id);
    assert.equal(Number(menuResponse.body.data[0].price), 125.50);

    const slotsResponse = await request(app)
      .get(`/api/v1/public/pongal/${f.event.slug}/outlets/${f.outlet.id}/slots`);

    assert.equal(slotsResponse.status, 200, JSON.stringify(slotsResponse.body));
    assert.equal(slotsResponse.body.data.length, 1);
    assert.equal(slotsResponse.body.data[0].availableQuantity, 10);
  } finally {
    await cleanup(f.company.id, f.event.id);
  }
});


test("Pongal booking rejects invalid customer and request details", async () => {
  const f = await createFixture();

  try {
    const validBody = {
      outletId: f.outlet.id,
      slotId: f.slot.id,
      clientRequestId: "validation-test-request",
      customerName: "Test Customer",
      customerPhone: "9000000000",
      items: [{ menuItemId: f.menuItem.id, quantity: 1 }]
    };

    const invalidBodies = [
      { ...validBody, customerName: "" },
      { ...validBody, customerName: "A".repeat(121) },
      { ...validBody, customerPhone: "" },
      { ...validBody, customerPhone: "1".repeat(31) },
      { ...validBody, clientRequestId: "" },
      { ...validBody, clientRequestId: "R".repeat(101) }
    ];

    for (const body of invalidBodies) {
      const response = await request(app)
        .post(`/api/v1/public/pongal/${f.event.slug}/bookings`)
        .send(body);

      assert.equal(response.status, 400, JSON.stringify(response.body));
    }

    const [bookingCount, slot] = await Promise.all([
      prisma.pongalBooking.count({
        where: { eventId: f.event.id }
      }),
      prisma.pongalSlot.findUniqueOrThrow({
        where: { id: f.slot.id }
      })
    ]);

    assert.equal(bookingCount, 0);
    assert.equal(slot.reservedQuantity, 0);
  } finally {
    await cleanup(f.company.id, f.event.id);
  }
});
