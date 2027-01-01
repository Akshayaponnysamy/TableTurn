/*
 * Local computer only. Run after the seed.
 *   - writes LOGIN-DETAILS.txt
 *   - unless --no-demo: six branches, the menu from frontend/src/menuData.ts and
 *     TEST stock, so every screen has something to show.
 * Safe to run again: it never changes stock, prices or names that already exist.
 */
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/prisma";
import { getBusinessDate } from "../src/services/inventory.service";

const TEST_STOCK = 100;
const root = path.resolve(__dirname, "../..");

// The branch names the Pongal screen already listed.
const BRANCHES = [
  ["MAIN", "T. Nagar"],
  ["MYLAPORE", "Mylapore"],
  ["ADYAR", "Adyar"],
  ["VELACHERY", "Velachery"],
  ["ANNANAGAR", "Anna Nagar"],
  ["OMR", "OMR"]
];

function menuFromFrontend() {
  const source = readFileSync(path.join(root, "frontend/src/menuData.ts"), "utf8");
  const rows = source.matchAll(/\["(AF\d+)","([^"]*)","([^"]*)","([^"]*)","([^"]*)","([^"]*)"\]/g);
  const items = new Map<string, { name: string; category: string; price: number }>();

  // The same rule the screen uses: marked active and has a price.
  for (const [, , name, category, price, , active] of rows) {
    if (active.trim().toUpperCase() !== "Y" || !(Number(price) > 0)) continue;
    if (!items.has(name.toLowerCase())) {
      items.set(name.toLowerCase(), { name, category, price: Number(price) });
    }
  }
  return [...items.values()];
}

async function loadDemo(companyId: string) {
  const outlets = [];
  for (const [code, name] of BRANCHES) {
    let outlet = await prisma.outlet.findFirst({ where: { companyId, code } });
    if (!outlet) {
      outlet = await prisma.outlet.create({ data: { companyId, code, name } });
    } else if (outlet.name === "Main Outlet") {
      outlet = await prisma.outlet.update({ where: { id: outlet.id }, data: { name } });
    }
    const station = await prisma.station.upsert({
      where: { outletId_name: { outletId: outlet.id, name: "Main Kitchen" } },
      update: {},
      create: { name: "Main Kitchen", outletId: outlet.id, companyId }
    });
    outlets.push({ id: outlet.id, stationId: station.id });
  }

  const known = new Map(
    (await prisma.menuItem.findMany({ where: { companyId } })).map(item => [item.name.toLowerCase(), item.id])
  );
  const itemIds: string[] = [];
  for (const item of menuFromFrontend()) {
    const id = known.get(item.name.toLowerCase()) ??
      (await prisma.menuItem.create({ data: { companyId, ...item } })).id;
    itemIds.push(id);
  }

  const businessDate = getBusinessDate();
  for (const outlet of outlets) {
    await prisma.outletMenuItem.createMany({
      data: itemIds.map(menuItemId => ({
        outletId: outlet.id,
        menuItemId,
        assignedStationId: outlet.stationId,
        stockCount: TEST_STOCK,
        businessDate
      })),
      skipDuplicates: true
    });
  }

  // The owner looks after every branch, not only the first one.
  await prisma.staff.updateMany({
    where: { companyId, email: "owner@tableturn.test" },
    data: { outletId: null }
  });
  console.log(`Demo data: ${outlets.length} branches, ${itemIds.length} menu items, test stock ${TEST_STOCK} each.`);
}

async function main() {
  const company = await prisma.company.findFirstOrThrow({ where: { name: "TableTurn Demo Company" } });
  if (!process.argv.includes("--no-demo")) await loadDemo(company.id);

  const password = process.env.SEED_OWNER_PASSWORD || "TableTurn@123";
  writeFileSync(
    path.join(root, "LOGIN-DETAILS.txt"),
    [
      "TableTurn - local login (sirf is computer ke liye)",
      "",
      `Company ID : ${company.id}`,
      "Email      : owner@tableturn.test",
      `Password   : ${password}`,
      "",
      "Website    : http://localhost:5173",
      ""
    ].join("\r\n")
  );
}

main()
  .catch(error => {
    console.error("Local setup failed:", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
