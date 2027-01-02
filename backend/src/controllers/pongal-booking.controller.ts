import { Request, Response } from "express";
import {
  createPongalBooking,
  PongalBookingError
} from "../services/pongal-booking.service";

export async function createPublicPongalBooking(
  req: Request,
  res: Response
) {
  try {
    const {
      outletId,
      slotId,
      clientRequestId,
      customerName,
      customerPhone,
      items
    } = req.body ?? {};

    const phone = typeof customerPhone === "string" ? customerPhone.replace(/[\s()-]/g, "") : "";
    // Same rule as the booking page.
    if (phone && !/^([6-9]\d{9}|\+[1-9]\d{7,14})$/.test(phone)) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid Indian mobile number or international phone number"
      });
    }

    const result = await createPongalBooking({
      eventSlug: String(req.params.slug ?? ""),
      outletId: typeof outletId === "string" ? outletId : "",
      slotId: typeof slotId === "string" ? slotId : "",
      clientRequestId:
        typeof clientRequestId === "string" ? clientRequestId : "",
      customerName: typeof customerName === "string" ? customerName : "",
      customerPhone: typeof customerPhone === "string" ? customerPhone : "",
      items: Array.isArray(items) ? items : []
    });

    return res.status(result.reused ? 200 : 201).json({
      success: true,
      reused: result.reused,
      message: result.reused
        ? "Existing booking returned"
        : "Booking reserved. Advance payment is pending.",
      data: {
        id: result.booking.id,
        reference: result.booking.reference,
        status: result.booking.status,
        advancePaymentStatus: result.booking.advancePaymentStatus,
        totalAmount: result.booking.totalAmount,
        advanceAmount: result.booking.advanceAmount,
        balanceAmount: result.booking.balanceAmount,
        reservationExpiresAt: result.booking.reservationExpiresAt,
        outlet: {
          name: result.booking.outlet.name,
          code: result.booking.outlet.code
        },
        slot: {
          startsAt: result.booking.slot.startsAt,
          endsAt: result.booking.slot.endsAt
        },
        items: result.booking.items
      }
    });
  } catch (error) {
    if (error instanceof PongalBookingError) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message
      });
    }

    console.error("Public Pongal booking creation:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create Pongal booking"
    });
  }
}
