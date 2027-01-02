import { linkClientMenu } from "./client-menu-link.service";
import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";
import { getBusinessDate } from "./inventory.service";

export const MAX_IMPORT_ROWS = 1000;

export type ImportRow = Record<string, string>;

export interface RowResult {
  row: number; // line number in the file, header = 1
  name: string;
  status: "created" | "assigned" | "skipped" | "duplicate" | "invalid";
  message: string;
}

/** Minimal CSV reader: quoted fields, doubled quotes, CRLF. */
export function parseCsv(text: string): ImportRow[] {
  const table: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n") { row.push(field); table.push(row); row = []; field = ""; }
    else field += char;
  }
  if (quoted) throw new Error("The file has an unclosed quote");
  if (field !== "" || row.length) { row.push(field); table.push(row); }

  const header = (table.shift() ?? []).map(name => name.trim().toLowerCase());
  if (!header.includes("name") || !header.includes("price")) {
    throw new Error("The first line must contain at least: name,price");
  }

  return table
    .filter(cells => cells.some(cell => cell.trim()))
    .map(cells => Object.fromEntries(header.map((key, i) => [key, (cells[i] ?? "").trim()])));
}

function wholeNumber(value: string | undefined): number | null | undefined {
  if (!value) return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= 1_000_000 ? number : undefined;
}

/**
 * Imports one row. Existing prices and stock are never overwritten, so running
 * the same file again (or retrying a failed job) changes nothing twice.
 */
export async function importRow(
  companyId: string,
  outletId: string | null,
  row: ImportRow,
  line: number
): Promise<RowResult> {
  const name = row.name ?? "";
  const result = (status: RowResult["status"], message: string): RowResult =>
    ({ row: line, name, status, message });

  const price = Number(row.price);
  const stock = wholeNumber(row.stock);
  const dailyLimit = wholeNumber(row.daily_limit);

  if (!name || name.length > 100) return result("invalid", "Name is required (max 100 characters)");
  if (!Number.isFinite(price) || price <= 0 || price >= 100_000_000) return result("invalid", "Price must be greater than zero");
  if (stock === undefined) return result("invalid", "Stock must be a whole number");
  if (dailyLimit === undefined) return result("invalid", "Daily limit must be a whole number");

  let stationId: string | null = null;
  if (outletId && row.station) {
    const station = await prisma.station.findFirst({
      where: { companyId, outletId, isActive: true, name: { equals: row.station, mode: "insensitive" } }
    });
    if (!station) return result("invalid", `Unknown kitchen station: ${row.station}`);
    stationId = station.id;
  }

  return prisma.$transaction(async tx => {
    let item = await tx.menuItem.findFirst({
      where: { companyId, name: { equals: name, mode: "insensitive" } }
    });
    const created = !item;
    item ??= await tx.menuItem.create({
      data: { companyId, name, category: row.category || null, price: new Prisma.Decimal(row.price) }
    });

    await linkClientMenu(tx, companyId, item.id);

    if (!outletId) {
      return created
        ? result("created", "Added to the menu")
        : result("skipped", "Already on the menu");
    }

    const assigned = await tx.outletMenuItem.findUnique({
      where: { outletId_menuItemId: { outletId, menuItemId: item.id } }
    });
    if (assigned) return result("skipped", "Already in this outlet; stock left unchanged");

    await tx.outletMenuItem.create({
      data: {
        outletId,
        menuItemId: item.id,
        stockCount: stock ?? 0,
        dailyLimit,
        assignedStationId: stationId,
        businessDate: getBusinessDate(),
        isAvailable: (stock ?? 0) > 0 && dailyLimit !== 0
      }
    });
    await linkClientMenu(tx, companyId, item.id, outletId);

    return created
      ? result("created", "Added to the menu and outlet")
      : result("assigned", "Existing item added to this outlet");
  });
}
