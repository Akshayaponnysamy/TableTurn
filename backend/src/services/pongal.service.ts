import { randomInt } from "node:crypto";
import { Prisma, type PongalBookingStatus } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";
import { emitToOutlet } from "../lib/socket";

export class BookingError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "BookingError";
  }
}

/** Capacity row that counts every booking of one outlet on one day. */
const DAY = "DAY";

/*
 * Dates and time slots are the ones the Pongal screen already showed. Price,
 * advance share, limits and participating outlets are client decisions, so they
 * start empty and no booking is accepted until they are entered.
 */
export const DEFAULT_SETTINGS = {
  collectionDates: ["2027-01-14"],
  bookingOpenDate: "2027-01-02",
  bookingCloseDate: "2027-01-14",
  slots: Array.from({ length: 13 }, (_, i) => `${String(i + 8).padStart(2, "0")}:00`),
  outletIds: [] as string[],
  thaliPrice: null as Prisma.Decimal | null,
  advancePercent: null as number | null,
  slotLimit: null as number | null,
  dailyLimit: null as number | null,
  onlineBookingEnabled: false,
  unpaidExpiryMinutes: null as number | null
};

export type Settings = typeof DEFAULT_SETTINGS;

export async function getSettings(companyId: string): Promise<Settings> {
  const saved = await prisma.pongalSettings.findUnique({ where: { companyId } });
  return saved ?? { ...DEFAULT_SETTINGS };
}

/** Date and clock time in India, which has no daylight saving (UTC+05:30). */
export function indiaNow(now = new Date()) {
  const local = new Date(now.getTime() + 330 * 60_000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/** Why bookings cannot be taken now, or null when they can. */
export function closedReason(settings: Settings, outletId?: string): string | null {
  const missing = [
    settings.thaliPrice === null && "thali price",
    settings.advancePercent === null && "advance percentage",
    settings.slotLimit === null && "limit per time slot",
    settings.dailyLimit === null && "daily limit"
  ].filter(Boolean);

  if (missing.length) return `Booking is not set up yet. Missing: ${missing.join(", ")}`;
  if (outletId && !settings.outletIds.includes(outletId)) {
    return "This outlet is not taking Pongal bookings";
  }

  const today = indiaNow().date;
  if (today < settings.bookingOpenDate) return `Booking opens on ${settings.bookingOpenDate}`;
  if (today > settings.bookingCloseDate) return "Booking has closed";
  return null;
}

/** A slot lasts one hour. It can be booked until it has ended. */
function slotEnded(date: string, slot: string) {
  const now = indiaNow();
  if (date !== now.date) return date < now.date;

  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  return minutes(now.time) >= minutes(slot) + 60;
}

function announce(outletId: string) {
  try {
    emitToOutlet(outletId, "pongal:updated", { outletId });
  } catch (error) {
    console.error("Booking broadcast:", error);
  }
}

/**
 * Releases the capacity of a booking. The status condition makes sure this
 * happens only once, however many requests arrive together.
 */
async function release(
  id: string,
  companyId: string,
  status: PongalBookingStatus,
  extra: Prisma.PongalBookingWhereInput = {}
) {
  const released = await prisma.$transaction(async tx => {
    const changed = await tx.pongalBooking.updateMany({
      where: { id, companyId, status: "BOOKED", ...extra },
      data: { status }
    });
    if (changed.count !== 1) return null;

    const booking = await tx.pongalBooking.findUniqueOrThrow({ where: { id } });
    // Same order as reserving (day first), so the two cannot deadlock.
    for (const slot of [DAY, booking.slot]) {
      await tx.pongalCapacity.updateMany({
        where: { outletId: booking.outletId, collectionDate: booking.collectionDate, slot },
        data: { booked: { decrement: booking.quantity } }
      });
    }
    return booking;
  });

  if (released) announce(released.outletId);
  return released;
}

/** Online bookings whose advance never arrived give their places back. */
export async function expireUnpaid(companyId: string) {
  const { unpaidExpiryMinutes } = await getSettings(companyId);
  if (!unpaidExpiryMinutes) return;

  const unpaid = {
    source: "ONLINE",
    advancePaidAt: null,
    advanceAmount: { gt: 0 },
    createdAt: { lt: new Date(Date.now() - unpaidExpiryMinutes * 60_000) }
  };
  const stale = await prisma.pongalBooking.findMany({
    where: { companyId, status: "BOOKED", ...unpaid },
    select: { id: true }
  });

  for (const { id } of stale) await release(id, companyId, "EXPIRED", unpaid);
}

export async function availability(companyId: string, outletId: string, date: string) {
  await expireUnpaid(companyId);
  const settings = await getSettings(companyId);
  const rows = await prisma.pongalCapacity.findMany({
    where: { outletId, collectionDate: date, outlet: { companyId } }
  });
  const booked = new Map(rows.map(row => [row.slot, row.booked]));

  const closed =
    closedReason(settings, outletId) ??
    (settings.collectionDates.includes(date) ? null : "No collection on this date");
  const dayRemaining = Math.max(0, (settings.dailyLimit ?? 0) - (booked.get(DAY) ?? 0));

  return {
    date,
    closedReason: closed,
    dayRemaining: closed ? 0 : dayRemaining,
    slots: settings.slots.map(slot => ({
      slot,
      booked: booked.get(slot) ?? 0,
      remaining:
        closed || slotEnded(date, slot)
          ? 0
          : Math.max(0, Math.min((settings.slotLimit ?? 0) - (booked.get(slot) ?? 0), dayRemaining))
    }))
  };
}

/** Takes places for a booking, or throws when the day or the slot is full. */
async function reserve(
  tx: Prisma.TransactionClient,
  where: { outletId: string; date: string; slot: string },
  quantity: number,
  limits: { day: number; slot: number }
) {
  const { outletId, date, slot } = where;
  await tx.$executeRaw`
    INSERT INTO "PongalCapacity" ("outletId", "collectionDate", "slot", "booked")
    VALUES (${outletId}, ${date}, ${DAY}, 0), (${outletId}, ${date}, ${slot}, 0)
    ON CONFLICT DO NOTHING
  `;

  // The check and the increment are one statement, so two bookings for the last
  // place cannot both pass. The day is always taken first to avoid deadlocks.
  const steps = [
    { key: DAY, limit: limits.day, message: "No places left for this day" },
    { key: slot, limit: limits.slot, message: "This time slot is full" }
  ];
  for (const step of steps) {
    const changed = await tx.$executeRaw`
      UPDATE "PongalCapacity" SET "booked" = "booked" + ${quantity}
      WHERE "outletId" = ${outletId} AND "collectionDate" = ${date}
        AND "slot" = ${step.key} AND "booked" + ${quantity} <= ${step.limit}
    `;
    if (changed !== 1) throw new BookingError(step.message, 409);
  }
}

function newToken() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return "PGL-" + Array.from({ length: 6 }, () => letters[randomInt(letters.length)]).join("");
}

export const withOutlet = { outlet: { select: { name: true } } } as const;

export async function createBooking(
  input: any,
  context: { companyId: string; createdById: string | null; source: "COUNTER" | "ONLINE" }
) {
  const { companyId, source } = context;
  const outletId = String(input?.outletId ?? "");
  const customerName = typeof input?.customerName === "string" ? input.customerName.trim() : "";
  const phone = typeof input?.phone === "string" ? input.phone.trim() : "";
  const { quantity, date, slot } = input ?? {};
  const clientRequestId =
    typeof input?.clientRequestId === "string" && input.clientRequestId.trim()
      ? input.clientRequestId.trim().slice(0, 100)
      : null;

  if (!customerName || customerName.length > 80) throw new BookingError("Enter the customer name");
  if (!/^[6-9]\d{9}$/.test(phone)) throw new BookingError("Enter a valid 10-digit mobile number");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
    throw new BookingError("Quantity must be between 1 and 100");
  }
  if (source === "ONLINE" && !clientRequestId) throw new BookingError("clientRequestId is required");

  const outlet = await prisma.outlet.findFirst({ where: { id: outletId, companyId, isActive: true } });
  if (!outlet) throw new BookingError("Outlet not found", 404);

  /** The booking an earlier attempt of the same request already made. */
  const earlier = async () => {
    if (!clientRequestId) return null;
    const found = await prisma.pongalBooking.findFirst({
      where: { companyId, outletId, clientRequestId },
      include: withOutlet
    });
    // Never show another customer's booking to someone who reuses an id.
    if (found && found.phone !== phone) throw new BookingError("Use a new clientRequestId", 409);
    return found;
  };

  const repeat = await earlier();
  if (repeat) return { booking: repeat, replayed: true };

  await expireUnpaid(companyId);
  const settings = await getSettings(companyId);
  const closed = closedReason(settings, outletId);
  if (closed) throw new BookingError(closed, 409);
  if (!settings.collectionDates.includes(date)) throw new BookingError("No collection on this date");
  if (!settings.slots.includes(slot)) throw new BookingError("Unknown time slot");
  if (slotEnded(date, slot)) throw new BookingError("This time slot is over", 409);

  const unitPrice = settings.thaliPrice!;
  const totalAmount = unitPrice.mul(quantity);
  const advanceAmount = totalAmount.mul(settings.advancePercent!).div(100).toDecimalPlaces(2);

  for (let attempt = 1; ; attempt++) {
    try {
      const booking = await prisma.$transaction(async tx => {
        await reserve(tx, { outletId, date, slot }, quantity, {
          day: settings.dailyLimit!,
          slot: settings.slotLimit!
        });
        return tx.pongalBooking.create({
          data: {
            companyId, outletId, token: newToken(), customerName, phone, quantity,
            collectionDate: date, slot, unitPrice, totalAmount, advanceAmount,
            source, clientRequestId, createdById: context.createdById
          },
          include: withOutlet
        });
      });
      announce(outletId);
      return { booking, replayed: false };
    } catch (error) {
      // A twin request may have taken the place (or the request id) first.
      const twin = await earlier();
      if (twin) return { booking: twin, replayed: true };

      const tokenTaken =
        error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
      if (!tokenTaken || attempt >= 3) throw error;
    }
  }
}

export async function cancelBooking(id: string, companyId: string) {
  return release(id, companyId, "CANCELLED");
}

/** Staff record money they received. No payment gateway is connected. */
export async function recordPayment(id: string, companyId: string, type: "advance" | "balance") {
  const where: Prisma.PongalBookingWhereInput =
    type === "advance"
      ? { status: "BOOKED", advancePaidAt: null }
      : {
          status: { in: ["BOOKED", "COLLECTED"] },
          balancePaidAt: null,
          OR: [{ advancePaidAt: { not: null } }, { advanceAmount: 0 }]
        };
  const data = type === "advance" ? { advancePaidAt: new Date() } : { balancePaidAt: new Date() };

  const changed = await prisma.pongalBooking.updateMany({ where: { id, companyId, ...where }, data });
  const booking = await prisma.pongalBooking.findFirstOrThrow({
    where: { id, companyId },
    include: withOutlet
  });

  if (changed.count !== 1) {
    const done = type === "advance" ? booking.advancePaidAt : booking.balancePaidAt;
    if (!done) {
      throw new BookingError(
        booking.status === "CANCELLED" || booking.status === "EXPIRED"
          ? "This booking is no longer active"
          : "Collect the advance payment before marking the balance",
        409
      );
    }
  } else {
    announce(booking.outletId);
  }
  return booking;
}

export async function markCollected(id: string, companyId: string) {
  await prisma.pongalBooking.updateMany({
    where: { id, companyId, status: "BOOKED" },
    data: { status: "COLLECTED" }
  });
  const booking = await prisma.pongalBooking.findFirstOrThrow({
    where: { id, companyId },
    include: withOutlet
  });
  if (booking.status !== "COLLECTED") throw new BookingError("This booking is no longer active", 409);
  announce(booking.outletId);
  return booking;
}
