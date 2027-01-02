
import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client";
import * as bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  // ==============================
  // COMPANY A
  // ==============================
  let companyA = await prisma.company.findFirst({
    where: { name: "TableTurn Demo Company" }
  });

  if (!companyA) {
    companyA = await prisma.company.create({
      data: { name: "TableTurn Demo Company" }
    });
  }

  // ==============================
  // COMPANY B
  // ==============================
  let companyB = await prisma.company.findFirst({
    where: { name: "TableTurn Test Company B" }
  });

  if (!companyB) {
    companyB = await prisma.company.create({
      data: { name: "TableTurn Test Company B" }
    });
  }

  // ==============================
  // OUTLET A
  // ==============================
  let outletA = await prisma.outlet.findFirst({
    where: {
      companyId: companyA.id,
      code: "MAIN"
    }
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

  // ==============================
  // OUTLET B
  // ==============================
  let outletB = await prisma.outlet.findFirst({
    where: {
      companyId: companyB.id,
      code: "BRANCH-B"
    }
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

  // ==============================
  // KITCHEN STATION A
  // ==============================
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

  // ==============================
  // KITCHEN STATION B
  // ==============================
  await prisma.station.upsert({
    where: {
      outletId_name: {
        outletId: outletB.id,
        name: "Main Kitchen"
      }
    },
    update: {},
    create: {
      name: "Main Kitchen",
      outletId: outletB.id,
      companyId: companyB.id
    }
  });

  // ==============================
  // PASSWORD CONFIGURATION
  // ==============================
  const password =
    process.env.SEED_OWNER_PASSWORD || "TableTurn@123";

  if (
    process.env.NODE_ENV === "production" &&
    !process.env.SEED_OWNER_PASSWORD
  ) {
    throw new Error(
      "Set SEED_OWNER_PASSWORD before seeding a production database"
    );
  }

  const passwordHash = await bcrypt.hash(password, 10);

  // ==============================
  // COMPANY A OWNER
  // ==============================
  const ownerA = await prisma.staff.upsert({
    where: {
      companyId_email: {
        companyId: companyA.id,
        email: "owner@tableturn.test"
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
      email: "owner@tableturn.test",
      passwordHash,
      role: "OWNER",
      companyId: companyA.id,
      outletId: outletA.id
    }
  });

  // ==============================
  // COMPANY B OWNER
  // ==============================
  const ownerB = await prisma.staff.upsert({
    where: {
      companyId_email: {
        companyId: companyB.id,
        email: "owner-b@tableturn.test"
      }
    },
    update: {
      name: "Demo Owner B",
      passwordHash,
      role: "OWNER",
      outletId: outletB.id,
      isActive: true
    },
    create: {
      name: "Demo Owner B",
      email: "owner-b@tableturn.test",
      passwordHash,
      role: "OWNER",
      companyId: companyB.id,
      outletId: outletB.id
    }
  });

  // ==============================
  // SEED SUCCESS
  // ==============================
  console.log("\n========== TABLETURN SEED SUCCESS ==========");

  console.log("\n--- COMPANY A ---");
  console.log("Company A ID:", companyA.id);
  console.log("Outlet A ID:", outletA.id);
  console.log("Owner A ID:", ownerA.id);
  console.log("Login Company ID:", companyA.id);
  console.log("Login Email:", "owner@tableturn.test");
  console.log("Login Password:", password);

  console.log("\n--- COMPANY B ---");
  console.log("Company B ID:", companyB.id);
  console.log("Outlet B ID:", outletB.id);
  console.log("Owner B ID:", ownerB.id);
  console.log("Login Company ID:", companyB.id);
  console.log("Login Email:", "owner-b@tableturn.test");
  console.log("Login Password:", password);

  console.log("\n============================================\n");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
