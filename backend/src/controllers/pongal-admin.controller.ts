import { Request, Response } from "express";
import {
  PongalAdminError,
  getPongalAdminOverview,
  getPongalAdminBookings,
  getPongalAdminKitchenReport,
  markPongalAdvancePaid,
  markPongalBalancePaid,
  cancelPongalBooking,
  updatePongalKitchenStatus
} from "../services/pongal-admin.service";

import {
  PongalConfigError,
  createPongalEvent,
  updatePongalEvent,
  createPongalMenuItem,
  updatePongalMenuItem,
  configurePongalOutletMenuItem,
  createPongalSlot,
  updatePongalSlot
} from "../services/pongal-config.service";

function adminUser(req: Request) {
  const user = req.user!;

  return {
    companyId: user.companyId,
    role: user.role,
    outletId: user.outletId
  };
}


function requestedEventId(req: Request): string | undefined {
  return typeof req.query.eventId === "string"
    ? req.query.eventId
    : undefined;
}

function handleAdminError(res: Response, error: unknown) {
  if (error instanceof PongalAdminError || error instanceof PongalConfigError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message
    });
  }

  console.error("Pongal admin request failed:", error);

  return res.status(500).json({
    success: false,
    message: "Unable to process Pongal admin request"
  });
}

export async function getPongalAdminOverviewController(
  req: Request,
  res: Response
) {
  try {
    const eventId =
      typeof req.query.eventId === "string"
        ? req.query.eventId
        : undefined;

    const data = await getPongalAdminOverview(adminUser(req), eventId);

    return res.json({
      success: true,
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}

export async function getPongalAdminBookingsController(
  req: Request,
  res: Response
) {
  try {
    const outletId =
      typeof req.query.outletId === "string"
        ? req.query.outletId
        : undefined;

    const eventId =
      typeof req.query.eventId === "string"
        ? req.query.eventId
        : undefined;

    const data = await getPongalAdminBookings(
      adminUser(req),
      outletId,
      eventId
    );

    return res.json({
      success: true,
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}

export async function getPongalAdminKitchenReportController(
  req: Request,
  res: Response
) {
  try {
    const outletId =
      typeof req.query.outletId === "string"
        ? req.query.outletId
        : undefined;

    const eventId =
      typeof req.query.eventId === "string"
        ? req.query.eventId
        : undefined;

    const data = await getPongalAdminKitchenReport(
      adminUser(req),
      outletId,
      eventId
    );

    return res.json({
      success: true,
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}

export async function markPongalAdvancePaidController(
  req: Request,
  res: Response
) {
  try {
    const bookingId = String(req.params.bookingId);

    const data = await markPongalAdvancePaid(
      adminUser(req),
      bookingId
    );

    return res.json({
      success: true,
      message: "Advance payment marked as received",
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}

export async function markPongalBalancePaidController(
  req: Request,
  res: Response
) {
  try {
    const bookingId = String(req.params.bookingId);

    const data = await markPongalBalancePaid(
      adminUser(req),
      bookingId
    );

    return res.json({
      success: true,
      message: "Balance payment marked as received",
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}

export async function cancelPongalBookingController(
  req: Request,
  res: Response
) {
  try {
    const data = await cancelPongalBooking(adminUser(req), String(req.params.bookingId));
    return res.json({ success: true, message: "Booking cancelled", data });
  } catch (error) {
    if (error instanceof PongalAdminError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error("Cancel Pongal booking:", error);
    return res.status(500).json({ success: false, message: "Unable to cancel booking" });
  }
}

export async function updatePongalKitchenStatusController(
  req: Request,
  res: Response
) {
  try {
    const bookingId = String(req.params.bookingId);
    const nextStatus = req.body?.status;

    if (typeof nextStatus !== "string") {
      return res.status(400).json({
        success: false,
        message: "A valid kitchen status is required"
      });
    }

    const data = await updatePongalKitchenStatus(
      adminUser(req),
      bookingId,
      nextStatus
    );

    return res.json({
      success: true,
      message: "Kitchen status updated",
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}


export async function updatePongalEventController(
  req: Request,
  res: Response
) {
  try {
    const data = await updatePongalEvent(adminUser(req), req.body ?? {}, requestedEventId(req));

    return res.json({
      success: true,
      message: "Pongal event configuration updated",
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}

export async function createPongalMenuItemController(
  req: Request,
  res: Response
) {
  try {
    const data = await createPongalMenuItem(adminUser(req), req.body ?? {}, requestedEventId(req));

    return res.status(201).json({
      success: true,
      message: "Pongal menu item created",
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}

export async function updatePongalMenuItemController(
  req: Request,
  res: Response
) {
  try {
    const data = await updatePongalMenuItem(
      adminUser(req),
      String(req.params.menuItemId),
      req.body ?? {},
      requestedEventId(req)
    );

    return res.json({
      success: true,
      message: "Pongal menu item updated",
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}

export async function configurePongalOutletMenuItemController(
  req: Request,
  res: Response
) {
  try {
    const data = await configurePongalOutletMenuItem(
      adminUser(req),
      String(req.params.outletId),
      String(req.params.menuItemId),
      req.body ?? {},
      requestedEventId(req)
    );

    return res.json({
      success: true,
      message: "Outlet menu price and availability updated",
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}

export async function createPongalSlotController(
  req: Request,
  res: Response
) {
  try {
    const data = await createPongalSlot(
      adminUser(req),
      String(req.params.outletId),
      req.body ?? {},
      requestedEventId(req)
    );

    return res.status(201).json({
      success: true,
      message: "Pongal collection slot created",
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}

export async function updatePongalSlotController(
  req: Request,
  res: Response
) {
  try {
    const data = await updatePongalSlot(
      adminUser(req),
      String(req.params.slotId),
      req.body ?? {},
      requestedEventId(req)
    );

    return res.json({
      success: true,
      message: "Pongal collection slot updated",
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}


export async function createPongalEventController(
  req: Request,
  res: Response
) {
  try {
    const data = await createPongalEvent(adminUser(req), req.body ?? {});

    return res.status(201).json({
      success: true,
      message: "Pongal event created",
      data
    });
  } catch (error) {
    return handleAdminError(res, error);
  }
}
