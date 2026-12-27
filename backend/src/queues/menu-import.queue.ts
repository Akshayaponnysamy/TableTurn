import { createHash } from "node:crypto";
import { Job, Queue, Worker } from "bullmq";
import { importRow, ImportRow, RowResult } from "../services/menu-import.service";
import { emitToOutlet } from "../lib/socket";

export interface ImportJobData {
  companyId: string;
  outletId: string | null;
  rows: ImportRow[];
  results: RowResult[];
}

const queueName = () => process.env.MENU_IMPORT_QUEUE || "menu-import";
const connection = () => ({ url: process.env.REDIS_URL! });

let queue: Queue<ImportJobData> | null = null;
let worker: Worker<ImportJobData> | null = null;

export const importsEnabled = () => Boolean(process.env.REDIS_URL);

function getQueue() {
  if (!queue) {
    queue = new Queue<ImportJobData>(queueName(), { connection: connection() });
    queue.on("error", error => console.error("Import queue:", error.message));
  }
  return queue;
}

/** Fail quickly when Redis is unreachable instead of leaving the request open. */
function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Redis timeout")), 5000);
    })
  ]).finally(() => clearTimeout(timer));
}

/** The same file for the same outlet maps to the same job (idempotency). */
export async function enqueueImport(companyId: string, outletId: string | null, rows: ImportRow[]) {
  const jobId = createHash("sha256")
    .update(JSON.stringify([companyId, outletId, rows]))
    .digest("hex");

  return withTimeout((async () => {
    const existing = await getQueue().getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state !== "completed" && state !== "failed") return existing.id!;
      await existing.remove();
    }
    const job = await getQueue().add(
      "import",
      { companyId, outletId, rows, results: [] },
      {
        jobId,
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { age: 24 * 3600 },
        removeOnFail: { age: 24 * 3600 }
      }
    );
    return job.id!;
  })());
}

export function findImport(jobId: string) {
  return withTimeout(getQueue().getJob(jobId));
}

async function processImport(job: Job<ImportJobData>) {
  const { companyId, outletId, rows } = job.data;
  const results = [...job.data.results]; // kept across retries
  const seen = new Set<string>();

  for (let index = 0; index < rows.length; index++) {
    const key = (rows[index].name ?? "").toLowerCase();
    const repeated = key !== "" && seen.has(key);
    seen.add(key);
    if (index < results.length) continue;

    results.push(
      repeated
        ? { row: index + 2, name: rows[index].name, status: "duplicate", message: "Repeated in this file" }
        : await importRow(companyId, outletId, rows[index], index + 2)
    );
    await job.updateData({ ...job.data, results });
    await job.updateProgress(Math.round(((index + 1) / rows.length) * 100));
  }

  if (outletId) emitToOutlet(outletId, "inventory:updated", { outletId, items: [] });
  return { total: rows.length };
}

export function startImportWorker() {
  if (!importsEnabled() || worker) return;
  // One job at a time, so two imports cannot create the same item twice.
  worker = new Worker<ImportJobData>(queueName(), processImport, {
    connection: connection(),
    concurrency: 1
  });
  worker.on("failed", (job, error) => console.error(`Import ${job?.id} failed:`, error.message));
  worker.on("error", error => console.error("Import worker:", error.message));
}

export async function stopImports() {
  await worker?.close();
  await queue?.close();
  worker = null;
  queue = null;
}
