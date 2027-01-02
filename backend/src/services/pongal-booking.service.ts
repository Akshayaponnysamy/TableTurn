import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";

type BookingItemInput = {
  menuItemId: string;
  quantity: number;
};

type CreatePongalBookingInput = {
  eventSlug: string;
  outletId: string;
  slotId: string;
  clientRequestId: string;
  customerName: string;
  customerPhone: string;
  items: BookingItemInput[];
};

export class PongalBookingError extends Error {
  constructor(
    message: string,
    public statusCode: number
  ) {
    super(message);
    this.name = "PongalBookingError";
  }
}

function indiaDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map(part => [part.type, part.value])
  );

  return `${values.year}-${values.month}-${values.day}`;
}

function databaseDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function moneyFromCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

export async function createPongalBooking(
  input: CreatePongalBookingInput
) {
  const customerName = input.customerName.trim();
  const customerPhone = input.customerPhone.trim();
  const clientRequestId = input.clientRequestId.trim();

  if (
    !customerName ||
    customerName.length > 120 ||
    !customerPhone ||
    customerPhone.length > 30 ||
    !clientRequestId ||
    clientRequestId.length > 100
  ) {
    throw new PongalBookingError("Invalid customer or request details", 400);
  }

  if (
    !Array.isArray(input.items) ||
    input.items.length === 0 ||
    input.items.length > 30
  ) {
    throw new PongalBookingError("Select at least one menu item", 400);
  }

  const seenItems = new Set<string>();
  let totalQuantity = 0;

  for (const item of input.items) {
    if (
      !item.menuItemId ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 100
    ) {
      throw new PongalBookingError("Invalid menu item quantity", 400);
    }

    if (seenItems.has(item.menuItemId)) {
      throw new PongalBookingError("Duplicate menu items are not allowed", 400);
    }

    seenItems.add(item.menuItemId);
    totalQuantity += item.quantity;
  }

  if (totalQuantity > 200) {
    throw new PongalBookingError("Maximum 200 thalis per booking", 400);
  }

  const event = await prisma.pongalEvent.findFirst({
    where: {
      slug: input.eventSlug.trim(),
      isActive: true
    },
    select: {
      id: true,
      companyId: true,
      eventDate: true,
      bookingOpenDate: true,
      bookingCloseDate: true,
      dailyLimit: true
    }
  });

  if (!event) {
    throw new PongalBookingError("Pongal event is unavailable", 404);
  }

  const today = indiaDateKey(new Date());

  if (
    today < databaseDateKey(event.bookingOpenDate) ||
    today > databaseDateKey(event.bookingCloseDate)
  ) {
    throw new PongalBookingError("Pongal bookings are currently closed", 409);
  }

  const outlet = await prisma.outlet.findFirst({
    where: {
      id: input.outletId,
      companyId: event.companyId,
      isActive: true
    },
    select: { id: true }
  });

  if (!outlet) {
    throw new PongalBookingError("Invalid or inactive outlet", 404);
  }

  const holdMinutes = Number(process.env.PONGAL_PAYMENT_HOLD_MINUTES ?? 10);

  if (
    !Number.isInteger(holdMinutes) ||
    holdMinutes < 1 ||
    holdMinutes > 60
  ) {
    throw new PongalBookingError(
      "Invalid PONGAL_PAYMENT_HOLD_MINUTES configuration",
      500
    );
  }

  return prisma.$transaction(async tx => {
    const existing = await tx.pongalBooking.findUnique({
      where: {
        eventId_outletId_clientRequestId: {
          eventId: event.id,
          outletId: outlet.id,
          clientRequestId
        }
      },
      include: {
        items: true,
        outlet: { select: { name: true, code: true } },
        slot: { select: { startsAt: true, endsAt: true } }
      }
    });

    if (existing) {
      return { booking: existing, reused: true };
    }

    // Slots of one outlet share the daily limit, so those bookings queue up here first.
    if (event.dailyLimit !== null) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pongal-day:${event.id}:${outlet.id}`}))`;
    }

    const lockedSlots = await tx.$queryRaw<
      Array<{
        id: string;
        startsAt: Date;
        endsAt: Date;
        capacity: number;
        reservedQuantity: number;
      }>
    >`
      SELECT "id", "startsAt", "endsAt", "capacity", "reservedQuantity"
      FROM "PongalSlot"
      WHERE "id" = ${input.slotId}
        AND "eventId" = ${event.id}
        AND "companyId" = ${event.companyId}
        AND "outletId" = ${outlet.id}
        AND "isActive" = TRUE
      FOR UPDATE
    `;

    const slot = lockedSlots[0];

    if (!slot) {
      throw new PongalBookingError("Collection slot is unavailable", 404);
    }

    const existingAfterLock = await tx.pongalBooking.findUnique({
      where: {
        eventId_outletId_clientRequestId: {
          eventId: event.id,
          outletId: outlet.id,
          clientRequestId
        }
      },
      include: {
        items: true,
        outlet: { select: { name: true, code: true } },
        slot: { select: { startsAt: true, endsAt: true } }
      }
    });

    if (existingAfterLock) {
      return { booking: existingAfterLock, reused: true };
    }

    if (indiaDateKey(slot.startsAt) !== databaseDateKey(event.eventDate)) {
      throw new PongalBookingError(
        "Selected collection slot does not belong to the Pongal event date",
        409
      );
    }

    const now = new Date();

    if (slot.endsAt <= now) {
      throw new PongalBookingError("This collection time is over", 409);
    }

    const expiredBookings = await tx.pongalBooking.findMany({
      where: {
        slotId: slot.id,
        status: "PENDING_PAYMENT",
        reservationExpiresAt: { lte: now }
      },
      select: {
        id: true,
        items: { select: { quantity: true } }
      }
    });

    let releasedQuantity = 0;

    for (const booking of expiredBookings) {
      const updated = await tx.pongalBooking.updateMany({
        where: {
          id: booking.id,
          status: "PENDING_PAYMENT",
          reservationExpiresAt: { lte: now }
        },
        data: { status: "EXPIRED" }
      });

      if (updated.count === 1) {
        releasedQuantity += booking.items.reduce(
          (sum, item) => sum + item.quantity,
          0
        );
      }
    }

    if (releasedQuantity > 0) {
      await tx.pongalSlot.update({
        where: { id: slot.id },
        data: { reservedQuantity: { decrement: releasedQuantity } }
      });
    }

    const available =
      slot.capacity - slot.reservedQuantity + releasedQuantity;

    if (available < totalQuantity) {
      throw new PongalBookingError(
        `Only ${Math.max(0, available)} thalis are available in this slot`,
        409
      );
    }

    if (event.dailyLimit !== null) {
      const taken = await tx.pongalBookingItem.aggregate({
        _sum: { quantity: true },
        where: {
          booking: {
            eventId: event.id,
            outletId: outlet.id,
            OR: [
              { status: { in: ["CONFIRMED", "COMPLETED"] } },
              {
                status: "PENDING_PAYMENT",
                OR: [{ reservationExpiresAt: null }, { reservationExpiresAt: { gt: now } }]
              }
            ]
          }
        }
      });
      const left = event.dailyLimit - (taken._sum.quantity ?? 0);
      if (totalQuantity > left) {
        throw new PongalBookingError(
          `Only ${Math.max(0, left)} thalis are left at this outlet for the day`,
          409
        );
      }
    }

    const outletMenuItems = await tx.pongalOutletMenuItem.findMany({
      where: {
        eventId: event.id,
        companyId: event.companyId,
        outletId: outlet.id,
        menuItemId: { in: input.items.map(item => item.menuItemId) },
        isAvailable: true,
        price: { gt: 0 },
        menuItem: { isActive: true }
      },
      select: {
        menuItemId: true,
        price: true,
        menuItem: { select: { name: true } }
      }
    });

    if (outletMenuItems.length !== input.items.length) {
      throw new PongalBookingError(
        "One or more selected items are unavailable at this outlet",
        409
      );
    }

    const menuById = new Map(
      outletMenuItems.map(item => [item.menuItemId, item])
    );

    const bookingItems = input.items.map(item => {
      const menu = menuById.get(item.menuItemId);

      if (!menu || !menu.price) {
        throw new PongalBookingError("Invalid menu pricing", 409);
      }

      const unitPriceCents = Math.round(Number(menu.price) * 100);

      if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents <= 0) {
        throw new PongalBookingError("Invalid menu pricing", 409);
      }

      return {
        menuItemId: item.menuItemId,
        itemName: menu.menuItem.name,
        quantity: item.quantity,
        unitPriceCents,
        lineTotalCents: unitPriceCents * item.quantity
      };
    });

    const totalCents = bookingItems.reduce(
      (sum, item) => sum + item.lineTotalCents,
      0
    );

    const advanceCents = Math.floor((totalCents + 1) / 2);
    const balanceCents = totalCents - advanceCents;

    if (
      !Number.isSafeInteger(totalCents) ||
      totalCents <= 0 ||
      totalCents > 999999999
    ) {
      throw new PongalBookingError("Booking total is invalid", 400);
    }

    await tx.pongalSlot.update({
      where: { id: slot.id },
      data: { reservedQuantity: { increment: totalQuantity } }
    });

    const reference =
      `PGL-${Date.now().toString(36).toUpperCase()}-` +
      randomUUID().slice(0, 8).toUpperCase();

    const reservationExpiresAt = new Date(
      now.getTime() + holdMinutes * 60 * 1000
    );

    const booking = await tx.pongalBooking.create({
      data: {
        eventId: event.id,
        companyId: event.companyId,
        outletId: outlet.id,
        slotId: slot.id,
        reference,
        clientRequestId,
        customerName,
        customerPhone,
        status: "PENDING_PAYMENT",
        advancePaymentStatus: "PENDING",
        balancePaymentStatus: "PENDING",
        totalAmount: moneyFromCents(totalCents),
        advanceAmount: moneyFromCents(advanceCents),
        balanceAmount: moneyFromCents(balanceCents),
        reservationExpiresAt,
        items: {
          create: bookingItems.map(item => ({
            menuItemId: item.menuItemId,
            itemName: item.itemName,
            quantity: item.quantity,
            unitPrice: moneyFromCents(item.unitPriceCents),
            lineTotal: moneyFromCents(item.lineTotalCents)
          }))
        }
      },
      include: {
        items: true,
        outlet: { select: { name: true, code: true } },
        slot: { select: { startsAt: true, endsAt: true } }
      }
    });

    return { booking, reused: false };
  }, {
    maxWait: 5000,
    timeout: 15000
  });
}
