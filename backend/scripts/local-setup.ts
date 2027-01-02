/*
 * Local computer only. Run after the seed.
 *   - writes LOGIN-DETAILS.txt
 *   - unless --no-demo: six branches, the menu from frontend/src/menuData.ts (also
 *     linked to the New Order menu), TEST stock and one TEST Pongal event.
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
  const items = new Map<string, { name: string; category: string; price: number; gst: string }>();

  // The same rule the screen uses: marked active and has a price.
  for (const [, , name, category, price, gst, active] of rows) {
    if (active.trim().toUpperCase() !== "Y" || !(Number(price) > 0)) continue;
    if (!items.has(name.toLowerCase())) {
      items.set(name.toLowerCase(), { name, category, price: Number(price), gst });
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
  const demo = menuFromFrontend();
  for (const { gst: _gst, ...item } of demo) {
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

  await linkDemoMenu(companyId, outlets.map(outlet => outlet.id), demo, itemIds);
  await testPongalEvent(companyId, outlets.map(outlet => outlet.id));

  // The owner looks after every branch, not only the first one.
  await prisma.staff.updateMany({
    where: { companyId, email: "owner@tableturn.test" },
    data: { outletId: null }
  });
  console.log(`Demo data: ${outlets.length} branches, ${itemIds.length} menu items, test stock ${TEST_STOCK} each.`);
}

/** New Order reads the client menu, so every demo item needs a linked row and a branch price. */
async function linkDemoMenu(
  companyId: string,
  outletIds: string[],
  demo: ReturnType<typeof menuFromFrontend>,
  itemIds: string[]
) {
  const rows = await prisma.clientMenuItem.findMany({ where: { companyId } });
  const linked = new Set(rows.map(row => row.operationalMenuItemId).filter(Boolean));
  // With an imported client menu we only link matching names; we never add rows to it.
  const imported = rows.length > 0;
  let sourceRow = rows.reduce((max, row) => Math.max(max, row.sourceRow), 0);
  let added = 0;

  for (const [index, item] of demo.entries()) {
    const menuItemId = itemIds[index];
    if (linked.has(menuItemId)) continue;

    const match = rows.find(
      row => !row.operationalMenuItemId && row.name.toLowerCase() === item.name.toLowerCase()
    );
    let clientMenuItemId: string;
    if (match) {
      await prisma.clientMenuItem.update({
        where: { id: match.id },
        data: { operationalMenuItemId: menuItemId, isActive: true }
      });
      match.operationalMenuItemId = menuItemId;
      clientMenuItemId = match.id;
    } else if (!imported) {
      clientMenuItemId = (await prisma.clientMenuItem.create({
        data: {
          companyId,
          sourceRow: ++sourceRow,
          name: item.name,
          category: item.category,
          gstRate: item.gst,
          isActive: true,
          operationalMenuItemId: menuItemId
        }
      })).id;
    } else {
      continue;
    }

    await prisma.clientOutletMenuPrice.createMany({
      data: outletIds.map(outletId => ({
        outletId, clientMenuItemId, companyId, price: item.price, isAvailable: true
      })),
      skipDuplicates: true
    });
    added++;
  }
  console.log(`New Order menu: ${added} items linked.`);
}

const dayKey = (date: Date) => new Date(date.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** Sample values only, so the booking screens can be tried. Not the client's prices or limits. */
async function testPongalEvent(companyId: string, outletIds: string[]) {
  if (await prisma.pongalEvent.findFirst({ where: { companyId } })) return;
  if (await prisma.pongalEvent.findUnique({ where: { slug: "pongal-test" } })) return;

  const today = dayKey(new Date());
  const eventDay = today < "2027-01-14" ? "2027-01-14" : dayKey(new Date(Date.now() + 14 * 86400_000));
  const closeDay = new Date(Date.parse(eventDay) - 86400_000).toISOString().slice(0, 10);

  const event = await prisma.pongalEvent.create({
    data: {
      companyId,
      name: "Pongal TEST (sample data)",
      slug: "pongal-test",
      eventDate: new Date(eventDay),
      bookingOpenDate: new Date(today),
      bookingCloseDate: new Date(closeDay),
      isActive: true
    }
  });
  const item = await prisma.pongalMenuItem.create({
    data: { eventId: event.id, companyId, name: "TEST Pongal Thali", category: "Thali" }
  });
  await prisma.pongalOutletMenuItem.createMany({
    data: outletIds.map(outletId => ({
      eventId: event.id, companyId, outletId, menuItemId: item.id, price: 100, isAvailable: true
    }))
  });
  await prisma.pongalSlot.createMany({
    data: outletIds.flatMap(outletId =>
      [["09:00", "10:00"], ["10:00", "11:00"]].map(([from, to]) => ({
        eventId: event.id,
        companyId,
        outletId,
        startsAt: new Date(`${eventDay}T${from}:00+05:30`),
        endsAt: new Date(`${eventDay}T${to}:00+05:30`),
        capacity: 20,
        isActive: true
      }))
    )
  });
  console.log(`TEST Pongal event banaya (date ${eventDay}). Asli price aur limit Booking Setup mein daalo.`);
}

async function main() {
  const company = await prisma.company.findFirstOrThrow({ where: { name: "TableTurn Demo Company" } });
  if (!process.argv.includes("--no-demo")) await loadDemo(company.id);

  const password = process.env.SEED_OWNER_PASSWORD || "TableTurn@123";
  const other = await prisma.company.findFirst({ where: { name: "TableTurn Test Company B" } });
  const testEvent = await prisma.pongalEvent.findFirst({ where: { companyId: company.id, isActive: true } });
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
      ...(testEvent ? [`Customer Pongal booking : http://localhost:5173/pongal/${testEvent.slug}`] : []),
      ...(other
        ? ["", "Doosri company (tenant separation test)", `Company ID : ${other.id}`,
           "Email      : owner-b@tableturn.test", `Password   : ${password}`]
        : []),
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
