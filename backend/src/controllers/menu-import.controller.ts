import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { canAccessAnyOutlet } from "../utils/outlet-scope";
import { enqueueImport, findImport, importsEnabled } from "../queues/menu-import.queue";
import { MAX_IMPORT_ROWS, parseCsv } from "../services/menu-import.service";

const fail = (res: Response, status: number, message: string) =>
  res.status(status).json({ success: false, message });

// POST /api/v1/menu/import  { csv: string, outletId?: string }
export async function startMenuImport(req: Request, res: Response) {
  if (!importsEnabled()) return fail(res, 503, "Menu import is not configured (REDIS_URL missing)");

  const { csv, outletId } = req.body ?? {};
  if (typeof csv !== "string" || !csv.trim()) return fail(res, 400, "CSV content is required");
  if (outletId !== undefined && typeof outletId !== "string") return fail(res, 400, "Invalid outletId");

  let rows;
  try {
    rows = parseCsv(csv);
  } catch (error) {
    return fail(res, 400, (error as Error).message);
  }
  if (!rows.length) return fail(res, 400, "The file has no rows");
  if (rows.length > MAX_IMPORT_ROWS) return fail(res, 400, `Maximum ${MAX_IMPORT_ROWS} rows per file`);

  if (!canAccessAnyOutlet(req.user!.role) && req.user!.outletId && outletId && req.user!.outletId !== outletId) {
    return fail(res, 403, "You cannot access this outlet");
  }

  try {
    if (outletId) {
      const outlet = await prisma.outlet.findFirst({
        where: { id: outletId, companyId: req.user!.companyId, isActive: true }
      });
      if (!outlet) return fail(res, 404, "Outlet not found");
    }
    const jobId = await enqueueImport(req.user!.companyId, outletId || null, rows);
    return res.status(202).json({ success: true, data: { jobId } });
  } catch (error) {
    console.error("Start import:", error);
    return fail(res, 503, "Unable to queue the import");
  }
}

// GET /api/v1/menu/import/:jobId
export async function getMenuImport(req: Request, res: Response) {
  if (!importsEnabled()) return fail(res, 503, "Menu import is not configured (REDIS_URL missing)");

  try {
    const job = await findImport(String(req.params.jobId));
    if (!job || job.data.companyId !== req.user!.companyId) return fail(res, 404, "Import not found");

    const state = await job.getState();
    const results = job.data.results;
    return res.json({
      success: true,
      data: {
        jobId: job.id,
        state,
        progress: typeof job.progress === "number" ? job.progress : 0,
        total: job.data.rows.length,
        results,
        error: state === "failed" ? "Import failed. Upload the file again to retry." : null
      }
    });
  } catch (error) {
    console.error("Get import:", error);
    return fail(res, 503, "Unable to read the import status");
  }
}
