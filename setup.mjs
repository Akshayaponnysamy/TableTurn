/* One-time setup for running TableTurn on your own computer:  node setup.mjs */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const backend = path.join(root, "backend");
const frontend = path.join(root, "frontend");
const envFile = path.join(backend, ".env");

const stop = message => {
  console.error(`\n❌ ${message}\n`);
  process.exit(1);
};

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  stop(`Node.js 22.12 ya naya chahiye (abhi ${process.version}). https://nodejs.org se LTS install karo.`);
}

function step(title, command, args, options = {}) {
  console.log(`\n▶ ${title}`);
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.status !== 0) stop(`"${title}" fail ho gaya. Upar ka error padho (guide ka "Problem aaye to" dekho).`);
}

const node = (title, cwd, args, env) =>
  step(title, process.execPath, args, { cwd, env: { ...process.env, ...env } });

async function databaseUrl() {
  if (existsSync(envFile)) {
    const saved = readFileSync(envFile, "utf8").match(/^DATABASE_URL="?([^"\r\n]+)"?/m);
    if (saved) {
      console.log("\nbackend/.env pehle se hai, wahi database use hoga (badalna ho to ye file delete karo).");
      return saved[1];
    }
  }

  // PG_* variables skip the questions.
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const value = async (name, question, fallback) =>
    process.env[name] ?? ((await ask.question(`${question}${fallback ? ` [${fallback}]` : ""}: `)).trim() || fallback);

  console.log("\nPostgreSQL ki details (jo PostgreSQL install karte waqt rakhi thi):");
  const user = await value("PG_USER", "Username", "postgres");
  const password = await value("PG_PASSWORD", "Password (screen par dikhega)", "");
  const host = await value("PG_HOST", "Host", "localhost");
  const port = await value("PG_PORT", "Port", "5432");
  const database = await value("PG_DB", "Naya database name", "tableturn_pongal");
  ask.close();

  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(database)}`;
}

const url = await databaseUrl();
const env = { DATABASE_URL: url };

// npm is a .cmd file on Windows, so it needs a shell. No user input is in the command.
for (const [name, cwd] of [["Backend", backend], ["Frontend", frontend]]) {
  step(`${name} packages install (internet chahiye, 2-5 minute)`, "npm ci --no-audit --no-fund", [], { cwd, shell: true });
}

const prisma = path.join("node_modules", "prisma", "build", "index.js");
node("Prisma client banana", backend, [prisma, "generate"], env);
node("Database tables banana", backend, [prisma, "migrate", "deploy"], env);

if (!existsSync(envFile)) {
  writeFileSync(
    envFile,
    [
      "PORT=5000",
      `DATABASE_URL="${url}"`,
      `JWT_SECRET="${randomBytes(48).toString("hex")}"`,
      'FRONTEND_URL="http://localhost:5173,http://127.0.0.1:5173"',
      "# REDIS_URL only for the menu CSV import screen, e.g. redis://localhost:6379",
      ""
    ].join("\n")
  );
}
const frontendEnv = path.join(frontend, ".env");
if (!existsSync(frontendEnv)) writeFileSync(frontendEnv, "VITE_API_BASE_URL=http://localhost:5000\n");

node("Login accounts banana (seed)", backend, ["--import", "tsx", "prisma/seed.ts"], env);
node(
  "Branches, menu aur test stock daalna",
  backend,
  ["--import", "tsx", "scripts/local-setup.ts", ...process.argv.slice(2)],
  env
);

console.log("\n✅ Setup poora ho gaya. Login details LOGIN-DETAILS.txt mein hain.");
console.log("Ab START.bat chalao (ya: node start.mjs)\n");
