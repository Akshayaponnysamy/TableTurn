import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import app from "../app";
import { prisma } from "../lib/prisma";
import { hasPermission } from "../utils/permissions";
import { StaffRole } from "../generated/prisma/client";

let companyA = "";
let companyB = "";
let outletB = "";
let tokenA = "";

before(async () => {
  const a = await prisma.company.create({ data: { name: "Test A " + Date.now() } });
  const b = await prisma.company.create({ data: { name: "Test B " + Date.now() } });

  companyA = a.id;
  companyB = b.id;

  const outlet = await prisma.outlet.create({
    data: {
      name: "Private Outlet",
      code: "B-" + Date.now(),
      companyId: companyB
    }
  });

  outletB = outlet.id;

  const staff = await prisma.staff.create({
    data: {
      name: "Test Owner",
      email: "owner-" + Date.now() + "@example.com",
      passwordHash: await bcrypt.hash("TestPassword123!", 10),
      role: StaffRole.OWNER,
      companyId: companyA
    }
  });

  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is required");

  tokenA = jwt.sign({ companyId: companyA }, secret, {
    subject: staff.id,
    expiresIn: "1h"
  });
});

after(async () => {
  if (companyA && companyB) {
    await prisma.staff.deleteMany({
      where: { companyId: { in: [companyA, companyB] } }
    });
    await prisma.outlet.deleteMany({
      where: { companyId: { in: [companyA, companyB] } }
    });
    await prisma.company.deleteMany({
      where: { id: { in: [companyA, companyB] } }
    });
  }
  await prisma.$disconnect();
});

test("Cross-company outlet access returns 404", async () => {
  const response = await request(app)
    .get("/api/v1/outlets/" + outletB)
    .set("Authorization", "Bearer " + tokenA);

  assert.equal(response.status, 404);
});

test("Unauthenticated request returns 401", async () => {
  const response = await request(app).get("/api/v1/outlets");
  assert.equal(response.status, 401);
});

test("Staff role permissions are enforced", () => {
  assert.equal(hasPermission(StaffRole.OWNER, "staff:read"), true);
  assert.equal(hasPermission(StaffRole.ADMIN, "staff:read"), true);
  assert.equal(hasPermission(StaffRole.MANAGER, "staff:read"), true);
  assert.equal(hasPermission(StaffRole.CAPTAIN, "staff:read"), false);
  assert.equal(hasPermission(StaffRole.KITCHEN, "staff:read"), false);
  assert.equal(hasPermission(StaffRole.CASHIER, "staff:read"), false);
});

test("Pongal staff permissions enforce role boundaries", () => {
  // OWNER and ADMIN
  assert.equal(hasPermission(StaffRole.OWNER, "pongal:configure"), true);
  assert.equal(hasPermission(StaffRole.ADMIN, "pongal:configure"), true);
  assert.equal(hasPermission(StaffRole.ADMIN, "pongal:payment:update"), true);

  // MANAGER
  assert.equal(hasPermission(StaffRole.MANAGER, "pongal:read"), true);
  assert.equal(hasPermission(StaffRole.MANAGER, "pongal:configure"), true);
  assert.equal(hasPermission(StaffRole.MANAGER, "pongal:payment:update"), true);
  assert.equal(hasPermission(StaffRole.MANAGER, "pongal:kitchen:update"), true);

  // CASHIER: can view and update payment status only.
  assert.equal(hasPermission(StaffRole.CASHIER, "pongal:read"), true);
  assert.equal(hasPermission(StaffRole.CASHIER, "pongal:payment:update"), true);
  assert.equal(hasPermission(StaffRole.CASHIER, "pongal:configure"), false);
  assert.equal(hasPermission(StaffRole.CASHIER, "pongal:kitchen:update"), false);

  // KITCHEN: can view and update preparation only.
  assert.equal(hasPermission(StaffRole.KITCHEN, "pongal:read"), true);
  assert.equal(hasPermission(StaffRole.KITCHEN, "pongal:kitchen:update"), true);
  assert.equal(hasPermission(StaffRole.KITCHEN, "pongal:payment:update"), false);
  assert.equal(hasPermission(StaffRole.KITCHEN, "pongal:configure"), false);

  // CAPTAIN: no Pongal management access.
  assert.equal(hasPermission(StaffRole.CAPTAIN, "pongal:read"), false);
  assert.equal(hasPermission(StaffRole.CAPTAIN, "pongal:configure"), false);
  assert.equal(hasPermission(StaffRole.CAPTAIN, "pongal:payment:update"), false);
});
