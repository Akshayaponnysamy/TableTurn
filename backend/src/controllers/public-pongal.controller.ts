/*
 * Customer website: no login. Everything here answers 404 until online booking
 * is switched on in the Pongal settings.
 */
import { prisma } from "../lib/prisma";
import {
  BookingError,
  availability,
  closedReason,
  createBooking,
  expireUnpaid,
  getSettings,
  withOutlet
} from "../services/pongal.service";
import { handle } from "./pongal.controller";

async function openCompany(companyId: string) {
  const settings = await getSettings(companyId);
  if (!settings.onlineBookingEnabled) throw new BookingError("Online booking is not available", 404);
  return settings;
}

/** Only what the customer needs; no staff or internal ids. */
const view = (booking: any) => ({
  token: booking.token,
  status: booking.status,
  outlet: booking.outlet.name,
  customerName: booking.customerName,
  quantity: booking.quantity,
  date: booking.collectionDate,
  slot: booking.slot,
  totalAmount: booking.totalAmount,
  advanceAmount: booking.advanceAmount,
  advancePaid: Boolean(booking.advancePaidAt),
  balancePaid: Boolean(booking.balancePaidAt)
});

export const bookingInfo = handle(async (req, res) => {
  const companyId = String(req.params.companyId);
  const settings = await openCompany(companyId);
  const outlets = await prisma.outlet.findMany({
    where: { companyId, isActive: true, id: { in: settings.outletIds } },
    select: { id: true, name: true },
    orderBy: { name: "asc" }
  });
  res.json({
    success: true,
    data: {
      thaliPrice: settings.thaliPrice,
      advancePercent: settings.advancePercent,
      collectionDates: settings.collectionDates,
      slots: settings.slots,
      closedReason: closedReason(settings),
      outlets
    }
  });
});

export const publicAvailability = handle(async (req, res) => {
  const companyId = String(req.params.companyId);
  const settings = await openCompany(companyId);
  const outletId = String(req.query.outletId ?? "");
  if (!settings.outletIds.includes(outletId)) throw new BookingError("Outlet not found", 404);
  const data = await availability(companyId, outletId, String(req.query.date ?? ""));
  // How many others booked is not the customer's business.
  res.json({
    success: true,
    data: { ...data, slots: data.slots.map(({ slot, remaining }) => ({ slot, remaining })) }
  });
});

export const publicBooking = handle(async (req, res) => {
  const companyId = String(req.params.companyId);
  await openCompany(companyId);
  const { booking, replayed } = await createBooking(req.body, {
    companyId,
    createdById: null,
    source: "ONLINE"
  });
  res.status(replayed ? 200 : 201).json({ success: true, data: view(booking) });
});

export const publicStatus = handle(async (req, res) => {
  const companyId = String(req.params.companyId);
  await openCompany(companyId);
  await expireUnpaid(companyId);
  const booking = await prisma.pongalBooking.findFirst({
    where: {
      companyId,
      token: String(req.params.token).toUpperCase(),
      phone: String(req.query.phone ?? "")
    },
    include: withOutlet
  });
  if (!booking) throw new BookingError("Booking not found", 404);
  res.json({ success: true, data: view(booking) });
});
