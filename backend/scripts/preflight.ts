/*
 * Run by setup.mjs before migrating. Only reads the database.
 * Prints one line: RESULT empty | has-data | old-zip | failed-migration
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma";

const count = async (table: string) => {
  const [found] = await prisma.$queryRawUnsafe<{ ok: boolean }[]>(
    `SELECT to_regclass('public."${table}"') IS NOT NULL AS ok`
  );
  if (!found.ok) return 0;
  const [row] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${table}"`);
  return Number(row.n);
};

async function main() {
  let result = "empty";
  if (await count("_prisma_migrations")) {
    const rows = await prisma.$queryRaw<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }[]>`
      SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`;
    if (rows.some(row => row.migration_name === "20261231090000_add_pongal_booking" && !row.rolled_back_at)) {
      result = "old-zip";
    } else if (rows.some(row => !row.finished_at && !row.rolled_back_at)) {
      result = "failed-migration";
    }
  }
  if (result === "empty" && ((await count("MenuItem")) || (await count("Order")))) result = "has-data";
  console.log(`RESULT ${result}`);
}

main()
  // A database that does not exist yet is created by the migration step.
  .catch(() => console.log("RESULT empty"))
  .finally(() => prisma.$disconnect());
