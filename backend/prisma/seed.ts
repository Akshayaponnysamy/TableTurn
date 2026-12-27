import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client";
import * as bcrypt from "bcryptjs";



const prisma = new PrismaClient();

async function main() {
  // Company A
  let companyA = await prisma.company.findFirst({
    where: { name: "TableTurn Demo Company" }
  });

  if (!companyA) {
    companyA = await prisma.company.create({
      data: { name: "TableTurn Demo Company" }
    });
  }

  // Company B — cross-company access testing
  let companyB = await prisma.company.findFirst({
    where: { name: "TableTurn Test Company B" }
  });

  if (!companyB) {
    companyB = await prisma.company.create({
      data: { name: "TableTurn Test Company B" }
    });
  }

  // Outlet A
  let outletA = await prisma.outlet.findFirst({
    where: { companyId: companyA.id, code: "MAIN" }
  });

  if (!outletA) {
    outletA = await prisma.outlet.create({
      data: {
        name: "Main Outlet",
        code: "MAIN",
        companyId: companyA.id
      }
    });
  }

  // Outlet B
  let outletB = await prisma.outlet.findFirst({
    where: { companyId: companyB.id, code: "BRANCH-B" }
  });

  if (!outletB) {
    outletB = await prisma.outlet.create({
      data: {
        name: "Test Outlet B",
        code: "BRANCH-B",
        companyId: companyB.id
      }
    });
  }

  // Kitchen station
  await prisma.station.upsert({
    where: {
      outletId_name: {
        outletId: outletA.id,
        name: "Main Kitchen"
      }
    },
    update: {},
    create: {
      name: "Main Kitchen",
      outletId: outletA.id,
      companyId: companyA.id
    }
  });

  // Demo OWNER account
  const email = "owner@tableturn.test";
  const passwordHash = await bcrypt.hash("TableTurn@123", 10);

  const owner = await prisma.staff.upsert({
    where: {
      companyId_email: {
        companyId: companyA.id,
        email
      }
    },
    update: {
      name: "Demo Owner",
      passwordHash,
      role: "OWNER",
      outletId: outletA.id,
      isActive: true
    },
    create: {
      name: "Demo Owner",
      email,
      passwordHash,
      role: "OWNER",
      companyId: companyA.id,
      outletId: outletA.id
    }
  });

  console.log("\n========== TABLETURN SEED SUCCESS ==========");
  console.log("Company A ID:", companyA.id);
  console.log("Company B ID:", companyB.id);
  console.log("Outlet A ID:", outletA.id);
  console.log("Outlet B ID:", outletB.id);
  console.log("Owner ID:", owner.id);
  console.log("Login Company ID:", companyA.id);
  console.log("Login Email:", email);
  console.log("Login Password:", "TableTurn@123");
  console.log("============================================\n");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
