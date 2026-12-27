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
