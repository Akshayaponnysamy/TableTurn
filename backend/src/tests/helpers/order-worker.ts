// A second "server instance" for the concurrency tests: it has its own
// database connections and its own in-memory order queue.
import "dotenv/config";
import { prisma } from "../../lib/prisma";
import { createOrder } from "../../services/order.service";

process.on("message", async (message: any) => {
  if (message === "stop") {
    await prisma.$disconnect();
    process.exit(0);
  }

  try {
    await createOrder(message.input, message.user);
    process.send!({ ok: true });
  } catch (error: any) {
    process.send!({ ok: false, name: error?.name, code: error?.code });
  }
});

void prisma.$connect().then(() => process.send!("ready"));
