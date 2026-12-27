// tsc only emits JavaScript; copy Prisma's native query engine next to it.
const fs = require("node:fs");
const path = require("node:path");

const from = path.join(__dirname, "..", "src", "generated", "prisma");
const to = path.join(__dirname, "..", "dist", "generated", "prisma");

for (const file of fs.readdirSync(from)) {
  if (file.endsWith(".node")) fs.copyFileSync(path.join(from, file), path.join(to, file));
}
