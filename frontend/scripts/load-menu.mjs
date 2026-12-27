/* Optional: copies the active items in src/menuData.ts into one outlet.
   It WRITES to the backend named by API_URL. Run it deliberately.
   Required env: API_URL COMPANY_ID EMAIL PASSWORD OUTLET_ID STOCK
   Optional env: STATION_ID LIMIT (add at most N new items per run) */
import { readFileSync } from "node:fs";

const { API_URL, COMPANY_ID, EMAIL, PASSWORD, OUTLET_ID, STATION_ID, STOCK, LIMIT } =
  process.env;

if (![API_URL, COMPANY_ID, EMAIL, PASSWORD, OUTLET_ID, STOCK].every(Boolean)) {
  console.error("Set API_URL, COMPANY_ID, EMAIL, PASSWORD, OUTLET_ID and STOCK.");
  process.exit(1);
}

let token;
async function call(path, method = "GET", body) {
  const response = await fetch(`${API_URL}/api/v1${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${result.message}`);
  return result.data;
}

token = (
  await call("/auth/login", "POST", {
    companyId: COMPANY_ID,
    email: EMAIL,
    password: PASSWORD,
  })
).token;

const source = readFileSync(new URL("../src/menuData.ts", import.meta.url), "utf8");
const rows = [...source.matchAll(/\["(AF\d+)","([^"]*)","([^"]*)","([^"]*)","([^"]*)","([^"]*)"\]/g)];
const existing = new Map((await call("/menu")).map((item) => [item.name.toLowerCase(), item]));
const assigned = new Set(
  (await call(`/inventory/outlet/${OUTLET_ID}`)).map((row) => row.menuItemId)
);

let added = 0;
for (const [, , name, category, price, , active] of rows) {
  if (LIMIT && added >= Number(LIMIT)) break;
  if (active !== "Y" || !(Number(price) > 0)) continue;

  let item = existing.get(name.toLowerCase());
  if (!item) {
    item = await call("/menu", "POST", { name, category, price: Number(price) });
    existing.set(name.toLowerCase(), item);
  }
  // Never overwrite stock that is already set.
  if (assigned.has(item.id)) continue;

  await call("/inventory/assign", "POST", {
    outletId: OUTLET_ID,
    menuItemId: item.id,
    stockCount: Number(STOCK),
    ...(STATION_ID && { assignedStationId: STATION_ID }),
  });
  assigned.add(item.id);
  added++;
}

console.log(`Added ${added} items to outlet ${OUTLET_ID}.`);
