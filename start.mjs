/* Starts the backend and the website together:  node start.mjs */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const backend = path.join(root, "backend");
const frontend = path.join(root, "frontend");
const vite = path.join(frontend, "node_modules", "vite", "bin", "vite.js");

const stop = message => {
  console.error(`\n❌ ${message}\n`);
  process.exit(1);
};

if (!existsSync(path.join(backend, ".env")) || !existsSync(vite)) {
  stop("Pehle SETUP.bat chalao (ya: node setup.mjs).");
}

/** True when something already answers on this port. */
const busy = port =>
  new Promise(resolve => {
    const socket = net.connect({ port, host: "localhost" });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });

for (const port of [5000, 5173]) {
  if (await busy(port)) {
    stop(`Port ${port} pehle se chal raha hai. Purani TableTurn ki terminal windows band karo, phir dobara chalao.`);
  }
}

let closing = false;
const children = [];

function run(name, cwd, args) {
  const child = spawn(process.execPath, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", data => {
      for (const line of String(data).split(/\r?\n/)) {
        if (line.trim()) console.log(`[${name}] ${line}`);
      }
    });
  }
  child.on("exit", code => {
    if (!closing) {
      console.error(`\n❌ ${name} band ho gaya (code ${code}). Upar ka error dekho.`);
      shutdown(1);
    }
  });
  children.push(child);
}

function shutdown(code) {
  closing = true;
  for (const child of children) child.kill("SIGKILL");
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

run("backend", backend, ["--import", "tsx", "src/server.ts"]);
run("website", frontend, [vite, "--strictPort", ...(process.env.NO_OPEN ? [] : ["--open"])]);

console.log("\nWebsite: http://localhost:5173   |   Band karne ke liye: Ctrl + C\n");
