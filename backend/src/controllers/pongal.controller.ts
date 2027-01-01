import { Request, Response } from "express";
import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";
import { outsideOwnOutlet } from "../utils/outlet-scope";
import { hasPermission } from "../utils/permissions";
import {
  BookingError,
  DEFAULT_SETTINGS,
  availability,
  cancelBooking,
  createBooking,
  expireUnpaid,
  getSettings,
  markCollected,
  recordPayment,
  withOutlet
} from "../services/pongal.service";

/** Turns a BookingError into its status and anything else into a logged 500. */
export function handle(run: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      await run(req, res);
    } catch (error) {
      if (error instanceof BookingError) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      console.error("Pongal booking:", error);
      return res.status(500).json({ success: false, message: "Unable to complete the request" });
    }
  };
}

/**
 * The outlet filter for a signed-in user: the requested outlet, or their own.
 * Staff tied to one outlet can never see another.
 */
function outletFilter(req: Request): string | undefined {
  const requested = typeof req.query.outletId === "string" && req.query.outletId
    ? req.query.outletId
    : undefined;

  if (requested && outsideOwnOutlet(req, requested)) {
    throw new BookingError("You cannot access this outlet", 403);
  }
  const user = req.user!;
  return requested ?? (user.role !== "OWNER" && user.outletId ? user.outletId : undefined);
}

/** The booking named in the URL, if this user may act on it. */
async function ownBooking(req: Request) {
  const booking = await prisma.pongalBooking.findFirst({
    where: { id: String(req.params.id), companyId: req.user!.companyId },
    include: withOutlet
  });
  if (!booking) throw new BookingError("Booking not found", 404);
  if (outsideOwnOutlet(req, booking.outletId)) {
    throw new BookingError("You cannot access this outlet", 403);
  }
  return booking;
}

export const readSettings = handle(async (req, res) => {
  res.json({ success: true, data: await getSettings(req.user!.companyId) });
});

const isDate = (value: unknown) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);

const isList = (value: unknown, ok: (item: unknown) => boolean) =>
  Array.isArray(value) && value.length <= 100 && value.every(ok);

const optionalInt = (min: number, max: number) => (value: unknown) =>
  value === null || (Number.isInteger(value) && (value as number) >= min && (value as number) <= max);

const RULES: Record<keyof typeof DEFAULT_SETTINGS, (value: unknown) => boolean> = {
  collectionDates: v => isList(v, isDate) && (v as unknown[]).length > 0,
  bookingOpenDate: isDate,
  bookingCloseDate: isDate,
  slots: v => isList(v, s => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)) &&
    (v as unknown[]).length > 0,
  outletIds: v => isList(v, id => typeof id === "string"),
  thaliPrice: v => v === null || (typeof v === "number" && v > 0 && v <= 100_000),
  advancePercent: optionalInt(0, 100),
  slotLimit: optionalInt(0, 100_000),
  dailyLimit: optionalInt(0, 1_000_000),
  onlineBookingEnabled: v => typeof v === "boolean",
  unpaidExpiryMinutes: optionalInt(5, 10_080)
};

export const saveSettings = handle(async (req, res) => {
  const companyId = req.user!.companyId;
  const changes: Record<string, unknown> = {};

  for (const [key, valid] of Object.entries(RULES)) {
    const value = req.body?.[key];
    if (value === undefined) continue;
    if (!valid(value)) throw new BookingError(`Invalid value for ${key}`);
    changes[key] = Array.isArray(value) ? [...new Set(value)].sort() : value;
  }

  const current = await getSettings(companyId);
  const next = { ...current, ...changes } as typeof DEFAULT_SETTINGS;
  if (next.bookingOpenDate > next.bookingCloseDate) {
    throw new BookingError("Booking must open before it closes");
  }
  const owned = await prisma.outlet.count({ where: { companyId, id: { in: next.outletIds } } });
  if (owned !== next.outletIds.length) throw new BookingError("Unknown outlet in outletIds");

  const data = Object.fromEntries(
    Object.keys(RULES).map(key => [key, next[key as keyof typeof next]])
  ) as typeof DEFAULT_SETTINGS;

  const saved = await prisma.pongalSettings.upsert({
    where: { companyId },
    create: { companyId, ...data },
    update: data
  });
  res.json({ success: true, data: saved });
});

export const readAvailability = handle(async (req, res) => {
  const outletId = outletFilter(req);
  if (!outletId) throw new BookingError("outletId is required");
  const data = await availability(req.user!.companyId, outletId, String(req.query.date ?? ""));
  res.json({ success: true, data });
});

export const listBookings = handle(async (req, res) => {
  const companyId = req.user!.companyId;
  const outletId = outletFilter(req);
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 50) : "";
  await expireUnpaid(companyId);

  const data = await prisma.pongalBooking.findMany({
    where: {
      companyId,
      ...(outletId && { outletId }),
      ...(search && {
        OR: [
          { customerName: { contains: search, mode: "insensitive" as const } },
          { phone: { contains: search } },
          { token: { contains: search.toUpperCase() } }
        ]
      })
    },
    include: withOutlet,
    orderBy: { createdAt: "desc" },
    take: 2000
  });
  res.json({ success: true, data });
});

/** Totals per time slot for the kitchen; money only for staff who see bookings. */
export const readSummary = handle(async (req, res) => {
  const companyId = req.user!.companyId;
  const outletId = outletFilter(req);
  await expireUnpaid(companyId);
  const where = {
    companyId,
    ...(outletId && { outletId }),
    status: { in: ["BOOKED" as const, "COLLECTED" as const] }
  };

  const slots = await prisma.pongalBooking.groupBy({
    by: ["collectionDate", "slot"],
    where,
    _count: { _all: true },
    _sum: { quantity: true },
    orderBy: [{ collectionDate: "asc" }, { slot: "asc" }]
  });

  let money = null;
  if (hasPermission(req.user!.role as never, "booking:read")) {
    const sum = async (extra: Prisma.PongalBookingWhereInput) =>
      (await prisma.pongalBooking.aggregate({
        where: { ...where, ...extra },
        _sum: { totalAmount: true, advanceAmount: true }
      }))._sum;
    const zero = new Prisma.Decimal(0);
    const all = await sum({});
    const advancePaid = await sum({ advancePaidAt: { not: null } });
    const balancePaid = await sum({ balancePaidAt: { not: null } });
    const balanceReceived = (balancePaid.totalAmount ?? zero).sub(balancePaid.advanceAmount ?? zero);

    money = {
      totalSales: all.totalAmount ?? zero,
      advanceReceived: advancePaid.advanceAmount ?? zero,
      pendingBalance: (all.totalAmount ?? zero).sub(all.advanceAmount ?? zero).sub(balanceReceived)
    };
  }

  res.json({
    success: true,
    data: {
      bookings: slots.reduce((n, s) => n + s._count._all, 0),
      thalis: slots.reduce((n, s) => n + (s._sum.quantity ?? 0), 0),
      money,
      slots: slots.map(s => ({
        date: s.collectionDate,
        slot: s.slot,
        bookings: s._count._all,
        thalis: s._sum.quantity ?? 0
      }))
    }
  });
});

export const addBooking = handle(async (req, res) => {
  const user = req.user!;
  if (outsideOwnOutlet(req, req.body?.outletId)) {
    throw new BookingError("You cannot access this outlet", 403);
  }
  const { booking, replayed } = await createBooking(req.body, {
    companyId: user.companyId,
    createdById: user.id,
    source: "COUNTER"
  });
  res.status(replayed ? 200 : 201).json({ success: true, data: booking });
});

export const payBooking = handle(async (req, res) => {
  const type = req.body?.type;
  if (type !== "advance" && type !== "balance") {
    throw new BookingError("type must be advance or balance");
  }
  const booking = await ownBooking(req);
  res.json({ success: true, data: await recordPayment(booking.id, booking.companyId, type) });
});

export const collectBooking = handle(async (req, res) => {
  const booking = await ownBooking(req);
  res.json({ success: true, data: await markCollected(booking.id, booking.companyId) });
});

export const removeBooking = handle(async (req, res) => {
  const booking = await ownBooking(req);
  const cancelled = await cancelBooking(booking.id, booking.companyId);
  if (!cancelled) throw new BookingError("Only an active booking can be cancelled", 409);
  res.json({ success: true, data: { ...booking, status: "CANCELLED" } });
});
