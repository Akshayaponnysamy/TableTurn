import { prisma } from "../lib/prisma";
import { canAccessAnyOutlet } from "../utils/outlet-scope";

export class PongalAdminError extends Error {
  constructor(
    message: string,
    public statusCode: number = 400
  ) {
    super(message);
    this.name = "PongalAdminError";
  }
}

type AdminUser = {
  companyId: string;
  role: string;
  outletId: string | null;
};

async function getActiveEvent(companyId: string, eventId?: string) {
  const event = await prisma.pongalEvent.findFirst({
    where: eventId
      ? { id: eventId, companyId }
      : { companyId, isActive: true },
    orderBy: [
      { eventDate: "desc" },
      { createdAt: "desc" }
    ],
    select: {
      id: true,
      companyId: true,
      name: true,
      slug: true,
      eventDate: true,
      bookingOpenDate: true,
      bookingCloseDate: true,
      isActive: true
    }
  });

  if (!event) {
    throw new PongalAdminError(
      eventId ? "Pongal event not found" : "No active Pongal event found",
      404
    );
  }

  return event;
}

function getAllowedOutletId(user: AdminUser): string | null {
  if (canAccessAnyOutlet(user.role)) {
    return null;
  }

  if (!user.outletId) {
    throw new PongalAdminError(
      "Your staff account is not assigned to an outlet",
      403
    );
  }

  return user.outletId;
}

export async function getPongalAdminOverview(
  user: AdminUser,
  eventId?: string
) {
  const event = await getActiveEvent(user.companyId, eventId);
  const allowedOutletId = getAllowedOutletId(user);

  const events = await prisma.pongalEvent.findMany({
    where: { companyId: user.companyId },
    select: {
      id: true,
      companyId: true,
      name: true,
      slug: true,
      eventDate: true,
      bookingOpenDate: true,
      bookingCloseDate: true,
      dailyLimit: true,
      isActive: true
    },
    orderBy: [
      { eventDate: "desc" },
      { createdAt: "desc" }
    ]
  });

  const outlets = await prisma.outlet.findMany({
    where: {
      companyId: user.companyId,
      isActive: true,
      ...(allowedOutletId ? { id: allowedOutletId } : {})
    },
    select: {
      id: true,
      name: true,
      code: true,
      pongalOutletItems: {
        where: {
          eventId: event.id
        },
        select: {
          price: true,
          isAvailable: true,
          menuItem: {
            select: {
              id: true,
              name: true,
              isActive: true
            }
          }
        },
        orderBy: {
          menuItem: {
            sortOrder: "asc"
          }
        }
      },
      pongalSlots: {
        where: {
          eventId: event.id
        },
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          capacity: true,
          reservedQuantity: true,
          isActive: true
        },
        orderBy: {
          startsAt: "asc"
        }
      }
    },
    orderBy: {
      name: "asc"
    }
  });

  const menuItems = await prisma.pongalMenuItem.findMany({
    where: {
      eventId: event.id,
      companyId: user.companyId
    },
    select: {
      id: true,
      eventId: true,
      companyId: true,
      name: true,
      description: true,
      category: true,
      sortOrder: true,
      isActive: true
    },
    orderBy: [
      { sortOrder: "asc" },
      { name: "asc" }
    ]
  });

  return {
    event,
    events,
    menuItems,
    outlets
  };
}
export async function getPongalAdminBookings(
  user: AdminUser,
  outletId?: string,
  eventId?: string
) {
  const event = await getActiveEvent(user.companyId, eventId);
  const allowedOutletId = getAllowedOutletId(user);

  if (
    outletId &&
    allowedOutletId &&
    outletId !== allowedOutletId
  ) {
    throw new PongalAdminError("You cannot access this outlet", 403);
  }

  const effectiveOutletId = outletId || allowedOutletId;

  if (effectiveOutletId) {
    const outlet = await prisma.outlet.findFirst({
      where: {
        id: effectiveOutletId,
        companyId: user.companyId,
        isActive: true
      },
      select: { id: true }
    });

    if (!outlet) {
      throw new PongalAdminError("Outlet not found", 404);
    }
  }

  return prisma.pongalBooking.findMany({
    where: {
      eventId: event.id,
      companyId: user.companyId,
      ...(effectiveOutletId ? { outletId: effectiveOutletId } : {})
    },
    include: {
      outlet: {
        select: {
          id: true,
          name: true,
          code: true
        }
      },
      slot: {
        select: {
          id: true,
          startsAt: true,
          endsAt: true
        }
      },
      items: {
        select: {
          id: true,
          itemName: true,
          quantity: true,
          unitPrice: true,
          lineTotal: true
        }
      },
      payments: {
        select: { id: true, purpose: true, status: true, needsRefund: true, razorpayPaymentId: true }
      }
    },
    orderBy: {
      createdAt: "desc"
    }
  });
}
export async function getPongalAdminKitchenReport(
  user: AdminUser,
  outletId?: string,
  eventId?: string
) {
  const bookings = await getPongalAdminBookings(user, outletId, eventId);

  const activeBookings = bookings.filter(
    booking =>
      booking.advancePaymentStatus === "PAID" &&
      booking.status !== "CANCELLED" &&
      booking.status !== "EXPIRED"
  );

  const report = new Map<
    string,
    {
      outletId: string;
      outletName: string;
      slotId: string;
      startsAt: Date;
      endsAt: Date;
      bookingCount: number;
      thaliQuantity: number;
    }
  >();

  for (const booking of activeBookings) {
    const key = `${booking.outletId}:${booking.slotId}`;

    const existing = report.get(key) ?? {
      outletId: booking.outletId,
      outletName: booking.outlet.name,
      slotId: booking.slotId,
      startsAt: booking.slot.startsAt,
      endsAt: booking.slot.endsAt,
      bookingCount: 0,
      thaliQuantity: 0
    };

    existing.bookingCount += 1;
    existing.thaliQuantity += booking.items.reduce(
      (total, item) => total + item.quantity,
      0
    );

    report.set(key, existing);
  }

  return [...report.values()].sort(
    (a, b) =>
      a.startsAt.getTime() - b.startsAt.getTime() ||
      a.outletName.localeCompare(b.outletName)
  );
}
export async function markPongalAdvancePaid(
  user: AdminUser,
  bookingId: string
) {
  const allowedOutletId = getAllowedOutletId(user);

  return prisma.$transaction(async tx => {
    const booking = await tx.pongalBooking.findFirst({
      where: {
        id: bookingId,
        companyId: user.companyId,
        ...(allowedOutletId ? { outletId: allowedOutletId } : {})
      }
    });

    if (!booking) {
      throw new PongalAdminError("Booking not found", 404);
    }

    if (booking.advancePaymentStatus === "PAID") {
      return booking;
    }

    if (
      booking.status === "CANCELLED" ||
      booking.status === "EXPIRED" ||
      booking.status === "COMPLETED"
    ) {
      throw new PongalAdminError(
        "Advance payment cannot be updated for this booking",
        409
      );
    }

    if (
      booking.reservationExpiresAt &&
      booking.reservationExpiresAt <= new Date()
    ) {
      throw new PongalAdminError("Booking reservation has expired", 409);
    }

    if (booking.status !== "PENDING_PAYMENT") {
      throw new PongalAdminError(
        "Booking is not awaiting advance payment",
        409
      );
    }

    const result = await tx.pongalBooking.updateMany({
      where: {
        id: booking.id,
        companyId: user.companyId,
        eventId: booking.eventId,
        status: "PENDING_PAYMENT",
        advancePaymentStatus: "PENDING",
        OR: [
          { reservationExpiresAt: null },
          { reservationExpiresAt: { gt: new Date() } }
        ]
      },
      data: {
        advancePaymentStatus: "PAID",
        status: "CONFIRMED"
      }
    });

    if (result.count !== 1) {
      throw new PongalAdminError(
        "Booking changed before payment confirmation. Refresh and try again.",
        409
      );
    }

    return tx.pongalBooking.findUniqueOrThrow({
      where: { id: booking.id }
    });
  });
}
export async function markPongalBalancePaid(
  user: AdminUser,
  bookingId: string
) {
  const allowedOutletId = getAllowedOutletId(user);

  return prisma.$transaction(async tx => {
    const booking = await tx.pongalBooking.findFirst({
      where: {
        id: bookingId,
        companyId: user.companyId,
        ...(allowedOutletId ? { outletId: allowedOutletId } : {})
      }
    });

    if (!booking) {
      throw new PongalAdminError("Booking not found", 404);
    }

    if (booking.balancePaymentStatus === "PAID") {
      return booking;
    }

    if (booking.advancePaymentStatus !== "PAID") {
      throw new PongalAdminError(
        "Advance payment must be received first",
        409
      );
    }

    if (
      booking.status === "CANCELLED" ||
      booking.status === "EXPIRED" ||
      booking.status === "COMPLETED"
    ) {
      throw new PongalAdminError(
        "Balance payment cannot be updated for this booking",
        409
      );
    }

    const result = await tx.pongalBooking.updateMany({
      where: {
        id: booking.id,
        companyId: user.companyId,
        eventId: booking.eventId,
        advancePaymentStatus: "PAID",
        balancePaymentStatus: "PENDING",
        status: "CONFIRMED"
      },
      data: {
        balancePaymentStatus: "PAID"
      }
    });

    if (result.count !== 1) {
      throw new PongalAdminError(
        "Booking changed before payment confirmation. Refresh and try again.",
        409
      );
    }

    return tx.pongalBooking.findUniqueOrThrow({
      where: { id: booking.id }
    });
  });
}
const pongalKitchenTransitions: Record<string, string> = {
  NOT_QUEUED: "QUEUED",
  QUEUED: "PREPARING",
  PREPARING: "READY",
  READY: "COLLECTED"
};

export async function updatePongalKitchenStatus(
  user: AdminUser,
  bookingId: string,
  nextStatus: string
) {
  const allowedOutletId = getAllowedOutletId(user);

  if (
    !Object.values(pongalKitchenTransitions).includes(nextStatus)
  ) {
    throw new PongalAdminError("Invalid kitchen status", 400);
  }

  return prisma.$transaction(async tx => {
    const booking = await tx.pongalBooking.findFirst({
      where: {
        id: bookingId,
        companyId: user.companyId,
        ...(allowedOutletId ? { outletId: allowedOutletId } : {})
      }
    });

    if (!booking) {
      throw new PongalAdminError("Booking not found", 404);
    }

    if (
      booking.status !== "CONFIRMED" ||
      booking.advancePaymentStatus !== "PAID"
    ) {
      throw new PongalAdminError(
        "Only bookings with confirmed advance payment can enter the kitchen",
        409
      );
    }

    if (pongalKitchenTransitions[booking.kitchenStatus] !== nextStatus) {
      throw new PongalAdminError(
        "Invalid kitchen status transition",
        409
      );
    }

    const changed = await tx.pongalBooking.updateMany({
      where: {
        id: booking.id,
        companyId: user.companyId,
        eventId: booking.eventId,
        status: "CONFIRMED",
        kitchenStatus: booking.kitchenStatus
      },
      data: {
        kitchenStatus: nextStatus as
          | "QUEUED"
          | "PREPARING"
          | "READY"
          | "COLLECTED"
      }
    });

    if (changed.count !== 1) {
      throw new PongalAdminError(
        "Booking changed before kitchen update. Refresh and try again.",
        409
      );
    }

    return tx.pongalBooking.findUniqueOrThrow({
      where: { id: booking.id }
    });
  });
}


/** Cancels a booking and frees its places. Money already taken is flagged, never refunded here. */
export async function cancelPongalBooking(user: AdminUser, bookingId: string) {
  const allowedOutletId = getAllowedOutletId(user);

  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "PongalBooking" WHERE "id" = ${bookingId} FOR UPDATE`;
    const booking = await tx.pongalBooking.findFirst({
      where: {
        id: bookingId,
        companyId: user.companyId,
        ...(allowedOutletId ? { outletId: allowedOutletId } : {})
      },
      include: { items: { select: { quantity: true } } }
    });

    if (!booking) {
      throw new PongalAdminError("Booking not found", 404);
    }
    if (booking.status === "CANCELLED") {
      return tx.pongalBooking.findUniqueOrThrow({ where: { id: booking.id } });
    }
    if (booking.status === "COMPLETED" || booking.kitchenStatus === "COLLECTED") {
      throw new PongalAdminError("A collected booking cannot be cancelled", 409);
    }

    // An expired booking has already given its places back.
    if (booking.status !== "EXPIRED") {
      await tx.pongalSlot.update({
        where: { id: booking.slotId },
        data: { reservedQuantity: { decrement: booking.items.reduce((sum, item) => sum + item.quantity, 0) } }
      });
    }

    await tx.payment.updateMany({
      where: { pongalBookingId: booking.id, status: "PAID" },
      data: { needsRefund: true }
    });

    return tx.pongalBooking.update({
      where: { id: booking.id },
      data: { status: "CANCELLED", kitchenStatus: "NOT_QUEUED" }
    });
  });
}
