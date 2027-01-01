import { Request, Response } from "express";
import { prisma } from "../lib/prisma";

function pongalIndiaDateKey(date: Date): string {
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
export async function getPublicPongalEvent(req: Request, res: Response) {
  try {
    const slug = String(req.params.slug ?? "").trim();

    const event = await prisma.pongalEvent.findFirst({
      where: { slug, isActive: true },
      select: {
        id: true,
        name: true,
        slug: true,
        eventDate: true,
        bookingOpenDate: true,
        bookingCloseDate: true
      }
    });

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Pongal event not found"
      });
    }

    const todayKey = pongalIndiaDateKey(new Date());
    const openDateKey = event.bookingOpenDate.toISOString().slice(0, 10);
    const closeDateKey = event.bookingCloseDate.toISOString().slice(0, 10);

    return res.json({
      success: true,
      data: {
        ...event,
        bookingOpen: todayKey >= openDateKey && todayKey <= closeDateKey
      }
    });
  } catch (error) {
    console.error("Public Pongal event:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load Pongal event"
    });
  }
}

export async function getPublicPongalOutlets(req: Request, res: Response) {
  try {
    const slug = String(req.params.slug ?? "").trim();

    const event = await prisma.pongalEvent.findFirst({
      where: { slug, isActive: true },
      select: { id: true, companyId: true }
    });

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Pongal event not found"
      });
    }

    const outlets = await prisma.outlet.findMany({
      where: {
        companyId: event.companyId,
        isActive: true,
        pongalOutletItems: {
          some: {
            eventId: event.id,
            isAvailable: true
          }
        }
      },
      select: {
        id: true,
        name: true,
        code: true
      },
      orderBy: { name: "asc" }
    });

    return res.json({
      success: true,
      count: outlets.length,
      data: outlets
    });
  } catch (error) {
    console.error("Public Pongal outlets:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load Pongal outlets"
    });
  }
}

export async function getPublicPongalMenu(req: Request, res: Response) {
  try {
    const slug = String(req.params.slug ?? "").trim();
    const outletId = String(req.params.outletId ?? "").trim();

    const event = await prisma.pongalEvent.findFirst({
      where: { slug, isActive: true },
      select: { id: true, companyId: true }
    });

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Pongal event not found"
      });
    }

    const outlet = await prisma.outlet.findFirst({
      where: {
        id: outletId,
        companyId: event.companyId,
        isActive: true
      },
      select: { id: true, name: true }
    });

    if (!outlet) {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    const items = await prisma.pongalOutletMenuItem.findMany({
      where: {
        eventId: event.id,
        companyId: event.companyId,
        outletId,
        isAvailable: true,
        menuItem: { isActive: true },
        price: { not: null }
      },
      select: {
        price: true,
        menuItem: {
          select: {
            id: true,
            name: true,
            description: true,
            category: true
          }
        }
      },
      orderBy: { menuItem: { sortOrder: "asc" } }
    });

    return res.json({
      success: true,
      outlet,
      count: items.length,
      data: items.map(item => ({
        ...item.menuItem,
        price: item.price
      }))
    });
  } catch (error) {
    console.error("Public Pongal menu:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load Pongal menu"
    });
  }
}

export async function getPublicPongalSlots(req: Request, res: Response) {
  try {
    const slug = String(req.params.slug ?? "").trim();
    const outletId = String(req.params.outletId ?? "").trim();

    const event = await prisma.pongalEvent.findFirst({
      where: { slug, isActive: true },
      select: {
        id: true,
        companyId: true,
        eventDate: true
      }
    });

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Pongal event not found"
      });
    }

    const outlet = await prisma.outlet.findFirst({
      where: {
        id: outletId,
        companyId: event.companyId,
        isActive: true
      },
      select: { id: true }
    });

    if (!outlet) {
      return res.status(404).json({
        success: false,
        message: "Outlet not found"
      });
    }

    const eventDateKey = event.eventDate.toISOString().slice(0, 10);

    const allSlots = await prisma.pongalSlot.findMany({
      where: {
        eventId: event.id,
        companyId: event.companyId,
        outletId: outlet.id,
        isActive: true
      },
      select: {
        id: true,
        startsAt: true,
        endsAt: true
      },
      orderBy: { startsAt: "asc" }
    });

    const eventSlots = allSlots.filter(
      slot => pongalIndiaDateKey(slot.startsAt) === eventDateKey
    );

    for (const candidate of eventSlots) {
      await prisma.$transaction(async tx => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "PongalSlot"
          WHERE "id" = ${candidate.id}
            AND "eventId" = ${event.id}
            AND "companyId" = ${event.companyId}
            AND "outletId" = ${outlet.id}
          FOR UPDATE
        `;

        if (locked.length === 0) {
          return;
        }

        const now = new Date();

        const expired = await tx.pongalBooking.findMany({
          where: {
            slotId: candidate.id,
            status: "PENDING_PAYMENT",
            reservationExpiresAt: { lte: now }
          },
          select: {
            id: true,
            items: {
              select: { quantity: true }
            }
          }
        });

        if (expired.length === 0) {
          return;
        }

        let releaseQuantity = 0;

        for (const booking of expired) {
          const updated = await tx.pongalBooking.updateMany({
            where: {
              id: booking.id,
              status: "PENDING_PAYMENT",
              reservationExpiresAt: { lte: now }
            },
            data: { status: "EXPIRED" }
          });

          if (updated.count === 1) {
            releaseQuantity += booking.items.reduce(
              (sum, item) => sum + item.quantity,
              0
            );
          }
        }

        if (releaseQuantity > 0) {
          await tx.pongalSlot.update({
            where: { id: candidate.id },
            data: {
              reservedQuantity: { decrement: releaseQuantity }
            }
          });
        }
      }, {
        maxWait: 5000,
        timeout: 15000
      });
    }

    const slots = await prisma.pongalSlot.findMany({
      where: {
        id: { in: eventSlots.map(slot => slot.id) },
        eventId: event.id,
        companyId: event.companyId,
        outletId: outlet.id,
        isActive: true
      },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        capacity: true,
        reservedQuantity: true
      },
      orderBy: { startsAt: "asc" }
    });

    return res.json({
      success: true,
      data: slots.map(slot => ({
        ...slot,
        availableQuantity: Math.max(
          0,
          slot.capacity - slot.reservedQuantity
        )
      }))
    });
  } catch (error) {
    console.error("Public Pongal slots:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load Pongal collection slots"
    });
  }
}
