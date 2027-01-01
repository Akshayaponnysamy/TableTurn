import "dotenv/config";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import app from "../app";
import { prisma } from "../lib/prisma";
import { StaffRole } from "../generated/prisma/client";

const testCompanies: string[] = [];

async function createFixture() {
  const suffix = randomUUID();
  const company = await prisma.company.create({
    data: { name: `Pongal Admin Test ${suffix}` }
  });
  testCompanies.push(company.id);

  const outlet = await prisma.outlet.create({
    data: {
      name: "Pongal Test Main",
      code: `PM${suffix.slice(0, 6)}`,
      companyId: company.id
    }
  });

  const secondOutlet = await prisma.outlet.create({
    data: {
      name: "Pongal Test Second",
      code: `PS${suffix.slice(0, 6)}`,
      companyId: company.id
    }
  });

  const event = await prisma.pongalEvent.create({
    data: {
      companyId: company.id,
      name: "Pongal Admin Test Event",
      slug: `pongal-admin-${suffix}`,
      eventDate: new Date("2027-01-14T00:00:00.000Z"),
      bookingOpenDate: new Date("2027-01-02T00:00:00.000Z"),
      bookingCloseDate: new Date("2027-01-14T00:00:00.000Z"),
      isActive: true
    }
  });

  const jwtSecret: string =
    process.env.JWT_SECRET ??
    (() => {
      throw new Error("JWT_SECRET is required");
    })();

  async function createStaff(role: StaffRole, outletId?: string) {
    const staff = await prisma.staff.create({
      data: {
        name: `Test ${role}`,
        email: `${role.toLowerCase()}-${suffix}@example.com`,
        passwordHash: "test-only-hash",
        role,
        companyId: company.id,
        ...(outletId ? { outletId } : {})
      }
    });

    return jwt.sign({ companyId: company.id }, jwtSecret, {
      subject: staff.id,
      expiresIn: "1h"
    });
  }

  return {
    company,
    outlet,
    secondOutlet,
    event,
    ownerToken: await createStaff(StaffRole.OWNER),
    adminToken: await createStaff(StaffRole.ADMIN),
    managerToken: await createStaff(StaffRole.MANAGER, outlet.id)
  };
}

after(async () => {
  for (const companyId of testCompanies) {
    const events = await prisma.pongalEvent.findMany({
      where: { companyId },
      select: { id: true }
    });

    for (const event of events) {
      await prisma.pongalBooking.deleteMany({
        where: { eventId: event.id }
      });
      await prisma.pongalSlot.deleteMany({
        where: { eventId: event.id }
      });
      await prisma.pongalOutletMenuItem.deleteMany({
        where: { eventId: event.id }
      });
      await prisma.pongalMenuItem.deleteMany({
        where: { eventId: event.id }
      });
    }

    await prisma.pongalEvent.deleteMany({ where: { companyId } });
    await prisma.staff.deleteMany({ where: { companyId } });
    await prisma.outlet.deleteMany({ where: { companyId } });
    await prisma.company.deleteMany({ where: { id: companyId } });
  }

  await prisma.$disconnect();
});

test("Pongal event creation enforces OWNER and ADMIN permissions and rejects duplicate slugs", async () => {
  const f = await createFixture();

  const ownerResponse = await request(app)
    .post("/api/v1/pongal/admin/events")
    .set("Authorization", `Bearer ${f.ownerToken}`)
    .send({
      name: "Owner Created Event",
      slug: `owner-event-${randomUUID()}`,
      eventDate: "2027-02-14",
      bookingOpenDate: "2027-02-01",
      bookingCloseDate: "2027-02-14"
    });

  assert.equal(ownerResponse.status, 201, JSON.stringify(ownerResponse.body));
  assert.equal(ownerResponse.body.data.name, "Owner Created Event");

  const adminResponse = await request(app)
    .post("/api/v1/pongal/admin/events")
    .set("Authorization", `Bearer ${f.adminToken}`)
    .send({
      name: "Admin Created Event",
      slug: `admin-event-${randomUUID()}`,
      eventDate: "2027-03-14",
      bookingOpenDate: "2027-03-01",
      bookingCloseDate: "2027-03-14"
    });

  assert.equal(adminResponse.status, 201, JSON.stringify(adminResponse.body));
  assert.equal(adminResponse.body.data.name, "Admin Created Event");

  const managerResponse = await request(app)
    .post("/api/v1/pongal/admin/events")
    .set("Authorization", `Bearer ${f.managerToken}`)
    .send({
      name: "Manager Restricted Event",
      slug: `manager-event-${randomUUID()}`,
      eventDate: "2027-04-14",
      bookingOpenDate: "2027-04-01",
      bookingCloseDate: "2027-04-14"
    });

  assert.equal(managerResponse.status, 403);

  const duplicateResponse = await request(app)
    .post("/api/v1/pongal/admin/events")
    .set("Authorization", `Bearer ${f.ownerToken}`)
    .send({
      name: "Duplicate Slug Event",
      slug: f.event.slug,
      eventDate: "2027-05-14",
      bookingOpenDate: "2027-05-01",
      bookingCloseDate: "2027-05-14"
    });

  assert.equal(duplicateResponse.status, 409);
});

test("Pongal overview includes outlets without slots and the shared menu", async () => {
  const f = await createFixture();

  const menuItem = await prisma.pongalMenuItem.create({
    data: {
      eventId: f.event.id,
      companyId: f.company.id,
      name: "Shared Test Thali"
    }
  });

  const response = await request(app)
    .get("/api/v1/pongal/admin/overview")
    .set("Authorization", `Bearer ${f.ownerToken}`);

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.data.outlets.length, 2);
  assert.equal(response.body.data.menuItems.length, 1);
  assert.equal(response.body.data.menuItems[0].id, menuItem.id);
});

test("Only OWNER or ADMIN can create shared Pongal menu items", async () => {
  const f = await createFixture();

  const managerResponse = await request(app)
    .post("/api/v1/pongal/admin/menu-items")
    .set("Authorization", `Bearer ${f.managerToken}`)
    .send({ name: "Manager Restricted Item" });

  assert.equal(managerResponse.status, 403);

  const ownerResponse = await request(app)
    .post("/api/v1/pongal/admin/menu-items")
    .set("Authorization", `Bearer ${f.ownerToken}`)
    .send({ name: "Owner Created Thali" });

  assert.equal(ownerResponse.status, 201, JSON.stringify(ownerResponse.body));
  assert.equal(ownerResponse.body.data.name, "Owner Created Thali");
});

test("Managers can configure only their assigned outlet menu price", async () => {
  const f = await createFixture();

  const menuItem = await prisma.pongalMenuItem.create({
    data: {
      eventId: f.event.id,
      companyId: f.company.id,
      name: "Outlet Price Test Thali"
    }
  });

  const ownOutletResponse = await request(app)
    .put(`/api/v1/pongal/admin/outlets/${f.outlet.id}/menu-items/${menuItem.id}`)
    .set("Authorization", `Bearer ${f.managerToken}`)
    .send({ price: 145.50, isAvailable: true });

  assert.equal(ownOutletResponse.status, 200, JSON.stringify(ownOutletResponse.body));
  assert.equal(Number(ownOutletResponse.body.data.price), 145.50);
  assert.equal(ownOutletResponse.body.data.isAvailable, true);

  const otherOutletResponse = await request(app)
    .put(`/api/v1/pongal/admin/outlets/${f.secondOutlet.id}/menu-items/${menuItem.id}`)
    .set("Authorization", `Bearer ${f.managerToken}`)
    .send({ price: 150, isAvailable: true });

  assert.equal(otherOutletResponse.status, 403);

  const invalidPriceResponse = await request(app)
    .put(`/api/v1/pongal/admin/outlets/${f.outlet.id}/menu-items/${menuItem.id}`)
    .set("Authorization", `Bearer ${f.managerToken}`)
    .send({ price: -5, isAvailable: true });

  assert.equal(invalidPriceResponse.status, 400);
});

test("Pongal slots enforce event date and reserved capacity safeguards", async () => {
  const f = await createFixture();

  const invalidDateResponse = await request(app)
    .post(`/api/v1/pongal/admin/outlets/${f.outlet.id}/slots`)
    .set("Authorization", `Bearer ${f.ownerToken}`)
    .send({
      startsAt: "2027-01-15T02:30:00.000Z",
      endsAt: "2027-01-15T03:30:00.000Z",
      capacity: 10
    });

  assert.equal(invalidDateResponse.status, 400);

  const validResponse = await request(app)
    .post(`/api/v1/pongal/admin/outlets/${f.outlet.id}/slots`)
    .set("Authorization", `Bearer ${f.ownerToken}`)
    .send({
      startsAt: "2027-01-14T02:30:00.000Z",
      endsAt: "2027-01-14T03:30:00.000Z",
      capacity: 5
    });

  assert.equal(validResponse.status, 201, JSON.stringify(validResponse.body));

  const slotId = validResponse.body.data.id;

  await prisma.pongalSlot.update({
    where: { id: slotId },
    data: { reservedQuantity: 2 }
  });

  const capacityResponse = await request(app)
    .patch(`/api/v1/pongal/admin/slots/${slotId}`)
    .set("Authorization", `Bearer ${f.ownerToken}`)
    .send({ capacity: 1 });

  assert.equal(capacityResponse.status, 400);
});

test("Event date cannot change after collection slots exist", async () => {
  const f = await createFixture();

  await prisma.pongalSlot.create({
    data: {
      eventId: f.event.id,
      companyId: f.company.id,
      outletId: f.outlet.id,
      startsAt: new Date("2027-01-14T02:30:00.000Z"),
      endsAt: new Date("2027-01-14T03:30:00.000Z"),
      capacity: 10,
      isActive: true
    }
  });

  const response = await request(app)
    .patch("/api/v1/pongal/admin/event")
    .set("Authorization", `Bearer ${f.ownerToken}`)
    .send({ eventDate: "2027-01-15" });

  assert.equal(response.status, 400);
});





test("Pongal kitchen report counts only advance-confirmed bookings", async () => {
  const f = await createFixture();

  await prisma.pongalEvent.update({
    where: { id: f.event.id },
    data: { bookingOpenDate: new Date("2026-12-29T00:00:00.000Z") }
  });

  const menuItem = await prisma.pongalMenuItem.create({
    data: {
      eventId: f.event.id,
      companyId: f.company.id,
      name: "Kitchen Report Test Thali"
    }
  });

  await prisma.pongalOutletMenuItem.create({
    data: {
      eventId: f.event.id,
      companyId: f.company.id,
      outletId: f.outlet.id,
      menuItemId: menuItem.id,
      price: 200,
      isAvailable: true
    }
  });

  const slot = await prisma.pongalSlot.create({
    data: {
      eventId: f.event.id,
      companyId: f.company.id,
      outletId: f.outlet.id,
      startsAt: new Date("2027-01-14T02:30:00.000Z"),
      endsAt: new Date("2027-01-14T03:30:00.000Z"),
      capacity: 10,
      isActive: true
    }
  });

  const bookingResponse = await request(app)
    .post(`/api/v1/public/pongal/${f.event.slug}/bookings`)
    .send({
      outletId: f.outlet.id,
      slotId: slot.id,
      clientRequestId: randomUUID(),
      customerName: "Kitchen Report Test",
      customerPhone: "9000000000",
      items: [{ menuItemId: menuItem.id, quantity: 2 }]
    });

  assert.equal(bookingResponse.status, 201, JSON.stringify(bookingResponse.body));
  assert.equal(bookingResponse.body.data.status, "PENDING_PAYMENT");

  const pendingReport = await request(app)
    .get("/api/v1/pongal/admin/kitchen-report")
    .set("Authorization", `Bearer ${f.ownerToken}`);

  assert.equal(pendingReport.status, 200, JSON.stringify(pendingReport.body));
  assert.equal(pendingReport.body.data.length, 0);

  const paymentResponse = await request(app)
    .patch(`/api/v1/pongal/admin/bookings/${bookingResponse.body.data.id}/advance-payment`)
    .set("Authorization", `Bearer ${f.ownerToken}`);

  assert.equal(paymentResponse.status, 200, JSON.stringify(paymentResponse.body));

  const confirmedReport = await request(app)
    .get("/api/v1/pongal/admin/kitchen-report")
    .set("Authorization", `Bearer ${f.ownerToken}`);

  assert.equal(confirmedReport.status, 200, JSON.stringify(confirmedReport.body));
  assert.equal(confirmedReport.body.data.length, 1);
  assert.equal(confirmedReport.body.data[0].bookingCount, 1);
  assert.equal(confirmedReport.body.data[0].thaliQuantity, 2);
});
