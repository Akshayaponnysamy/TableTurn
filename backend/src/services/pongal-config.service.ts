import { prisma } from "../lib/prisma";
import { canAccessAnyOutlet } from "../utils/outlet-scope";

export class PongalConfigError extends Error {
  constructor(
    message: string,
    public statusCode: number = 400
  ) {
    super(message);
    this.name = "PongalConfigError";
  }
}

export type PongalConfigUser = {
  companyId: string;
  role: string;
  outletId: string | null;
};

function allowedOutletId(user: PongalConfigUser): string | null {
  if (canAccessAnyOutlet(user.role)) return null;

  if (!user.outletId) {
    throw new PongalConfigError(
      "Your staff account is not assigned to an outlet",
      403
    );
  }

  return user.outletId;
}

async function activeEvent(companyId: string, eventId?: string) {
  const event = await prisma.pongalEvent.findFirst({
    where: eventId
      ? { id: eventId, companyId }
      : { companyId, isActive: true },
    orderBy: [{ eventDate: "desc" }, { createdAt: "desc" }]
  });

  if (!event) {
    throw new PongalConfigError(
      eventId ? "Pongal event not found" : "No active Pongal event found",
      404
    );
  }

  return event;
}

async function assertOutletAccess(
  user: PongalConfigUser,
  outletId: string
) {
  const allowedId = allowedOutletId(user);

  if (allowedId && allowedId !== outletId) {
    throw new PongalConfigError(
      "You can only configure your assigned outlet",
      403
    );
  }

  const outlet = await prisma.outlet.findFirst({
    where: {
      id: outletId,
      companyId: user.companyId,
      isActive: true
    },
    select: { id: true }
  });

  if (!outlet) {
    throw new PongalConfigError("Active outlet not found", 404);
  }

  return outlet;
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new PongalConfigError(`${field} is required`);
  }

  return value.trim();
}

function validDate(value: unknown, field: string): Date {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw new PongalConfigError(`${field} must use YYYY-MM-DD format`);
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new PongalConfigError(`${field} is not a valid date`);
  }

  return date;
}

function validPrice(value: unknown): string {
  const price = typeof value === "number" ? value : Number(value);

  if (
    value === null ||
    value === undefined ||
    value === "" ||
    !Number.isFinite(price) ||
    price <= 0 ||
    price > 99999999.99 ||
    Math.round(price * 100) !== price * 100
  ) {
    throw new PongalConfigError(
      "Price must be positive and have at most two decimal places"
    );
  }

  return price.toFixed(2);
}

function validCapacity(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value <= 0
  ) {
    throw new PongalConfigError(
      "Capacity must be a positive whole number"
    );
  }

  return value;
}

function validSlotDate(value: unknown, field: string): Date {
  if (typeof value !== "string" || !value.trim()) {
    throw new PongalConfigError(`${field} is required`);
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new PongalConfigError(`${field} must be a valid date and time`);
  }

  return date;
}

function indiaDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );

  return `${values.year}-${values.month}-${values.day}`;
}

export {
  activeEvent,
  allowedOutletId,
  assertOutletAccess,
  requiredText,
  validDate,
  validPrice,
  validCapacity,
  validSlotDate,
  indiaDateKey
};

export async function updatePongalEvent(
  user: PongalConfigUser,
  input: {
    name?: unknown;
    eventDate?: unknown;
    bookingOpenDate?: unknown;
    bookingCloseDate?: unknown;
    dailyLimit?: unknown;
  },
  eventId?: string
) {
  if (!canAccessAnyOutlet(user.role)) {
    throw new PongalConfigError(
      "Only OWNER or ADMIN can change shared event settings",
      403
    );
  }

  const event = await activeEvent(user.companyId, eventId);

  if (
    input.eventDate !== undefined &&
    validDate(input.eventDate, "Event date").getTime() !== event.eventDate.getTime()
  ) {
    const [slotCount, bookingCount] = await Promise.all([
      prisma.pongalSlot.count({
        where: { eventId: event.id, companyId: user.companyId }
      }),
      prisma.pongalBooking.count({
        where: { eventId: event.id, companyId: user.companyId }
      })
    ]);

    if (slotCount > 0 || bookingCount > 0) {
      throw new PongalConfigError(
        "Event date cannot be changed after collection slots or bookings exist"
      );
    }
  }

  const name =
    input.name === undefined
      ? event.name
      : requiredText(input.name, "Event name");

  const eventDate =
    input.eventDate === undefined
      ? event.eventDate
      : validDate(input.eventDate, "Event date");

  const bookingOpenDate =
    input.bookingOpenDate === undefined
      ? event.bookingOpenDate
      : validDate(input.bookingOpenDate, "Booking opening date");

  const bookingCloseDate =
    input.bookingCloseDate === undefined
      ? event.bookingCloseDate
      : validDate(input.bookingCloseDate, "Booking closing date");

  if (
    bookingOpenDate.getTime() > bookingCloseDate.getTime() ||
    bookingCloseDate.getTime() > eventDate.getTime()
  ) {
    throw new PongalConfigError(
      "Booking dates must be ordered: opening date, closing date, then event date"
    );
  }

  if (
    input.name === undefined &&
    input.eventDate === undefined &&
    input.bookingOpenDate === undefined &&
    input.bookingCloseDate === undefined &&
    input.dailyLimit === undefined
  ) {
    throw new PongalConfigError("No event changes were provided");
  }

  return prisma.pongalEvent.update({
    where: { id: event.id },
    data: {
      name,
      eventDate,
      bookingOpenDate,
      bookingCloseDate,
      dailyLimit: optionalDailyLimit(input.dailyLimit)
    }
  });
}

/** undefined keeps the saved value; empty removes the limit. */
function optionalDailyLimit(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100000) {
    throw new PongalConfigError("Daily limit must be a whole number of 1 or more, or empty");
  }
  return limit;
}



export async function createPongalMenuItem(
  user: PongalConfigUser,
  input: {
    name?: unknown;
    description?: unknown;
    category?: unknown;
    sortOrder?: unknown;
  },
  eventId?: string
) {
  if (!canAccessAnyOutlet(user.role)) {
    throw new PongalConfigError("Only OWNER or ADMIN can manage shared menu items", 403);
  }

  const event = await activeEvent(user.companyId, eventId);
  const name = requiredText(input.name, "Menu item name");

  const description =
    input.description === undefined || input.description === null
      ? null
      : requiredText(input.description, "Description");

  const category =
    input.category === undefined || input.category === null
      ? null
      : requiredText(input.category, "Category");

  const sortOrder =
    input.sortOrder === undefined ? 0 : input.sortOrder;

  if (
    typeof sortOrder !== "number" ||
    !Number.isInteger(sortOrder) ||
    sortOrder < 0
  ) {
    throw new PongalConfigError(
      "Sort order must be a non-negative whole number"
    );
  }

  return prisma.pongalMenuItem.create({
    data: {
      eventId: event.id,
      companyId: user.companyId,
      name,
      description,
      category,
      sortOrder,
      isActive: true
    }
  });
}

export async function updatePongalMenuItem(
  user: PongalConfigUser,
  menuItemId: string,
  input: {
    name?: unknown;
    description?: unknown;
    category?: unknown;
    sortOrder?: unknown;
    isActive?: unknown;
  },
  eventId?: string
) {
  if (!canAccessAnyOutlet(user.role)) {
    throw new PongalConfigError("Only OWNER or ADMIN can manage shared menu items", 403);
  }

  const event = await activeEvent(user.companyId, eventId);

  const existing = await prisma.pongalMenuItem.findFirst({
    where: {
      id: menuItemId,
      eventId: event.id,
      companyId: user.companyId
    }
  });

  if (!existing) {
    throw new PongalConfigError("Pongal menu item not found", 404);
  }

  const data: {
    name?: string;
    description?: string | null;
    category?: string | null;
    sortOrder?: number;
    isActive?: boolean;
  } = {};

  if (input.name !== undefined) {
    data.name = requiredText(input.name, "Menu item name");
  }

  if (input.description !== undefined) {
    data.description =
      input.description === null
        ? null
        : requiredText(input.description, "Description");
  }

  if (input.category !== undefined) {
    data.category =
      input.category === null
        ? null
        : requiredText(input.category, "Category");
  }

  if (input.sortOrder !== undefined) {
    if (
      typeof input.sortOrder !== "number" ||
      !Number.isInteger(input.sortOrder) ||
      input.sortOrder < 0
    ) {
      throw new PongalConfigError(
        "Sort order must be a non-negative whole number"
      );
    }

    data.sortOrder = input.sortOrder;
  }

  if (input.isActive !== undefined) {
    if (typeof input.isActive !== "boolean") {
      throw new PongalConfigError("isActive must be true or false");
    }

    data.isActive = input.isActive;
  }

  if (Object.keys(data).length === 0) {
    throw new PongalConfigError("No menu item changes were provided");
  }

  return prisma.pongalMenuItem.update({
    where: { id: existing.id },
    data
  });
}


export async function configurePongalOutletMenuItem(
  user: PongalConfigUser,
  outletId: string,
  menuItemId: string,
  input: {
    price?: unknown;
    isAvailable?: unknown;
  },
  eventId?: string
) {
  const event = await activeEvent(user.companyId, eventId);
  await assertOutletAccess(user, outletId);

  const menuItem = await prisma.pongalMenuItem.findFirst({
    where: {
      id: menuItemId,
      eventId: event.id,
      companyId: user.companyId
    }
  });

  if (!menuItem) {
    throw new PongalConfigError("Pongal menu item not found", 404);
  }

  if (!menuItem.isActive) {
    throw new PongalConfigError("Cannot configure an inactive menu item");
  }

  if (
    input.isAvailable !== undefined &&
    typeof input.isAvailable !== "boolean"
  ) {
    throw new PongalConfigError("isAvailable must be true or false");
  }

  const existing = await prisma.pongalOutletMenuItem.findFirst({
    where: {
      eventId: event.id,
      companyId: user.companyId,
      outletId,
      menuItemId
    }
  });

  let price: string | null;

  if (input.price === undefined) {
    price = existing?.price?.toString() ?? null;
  } else if (input.price === null) {
    price = null;
  } else {
    price = validPrice(input.price);
  }

  const isAvailable =
    input.isAvailable === undefined
      ? existing?.isAvailable ?? false
      : input.isAvailable;

  if (isAvailable && price === null) {
    throw new PongalConfigError(
      "A price is required before making a menu item available"
    );
  }

  return prisma.pongalOutletMenuItem.upsert({
    where: {
      eventId_outletId_menuItemId: {
        eventId: event.id,
        outletId,
        menuItemId
      }
    },
    create: {
      eventId: event.id,
      companyId: user.companyId,
      outletId,
      menuItemId,
      price,
      isAvailable
    },
    update: {
      price,
      isAvailable
    }
  });
}

export async function createPongalSlot(
  user: PongalConfigUser,
  outletId: string,
  input: {
    startsAt?: unknown;
    endsAt?: unknown;
    capacity?: unknown;
    isActive?: unknown;
  },
  eventId?: string
) {
  const event = await activeEvent(user.companyId, eventId);
  await assertOutletAccess(user, outletId);

  const startsAt = validSlotDate(input.startsAt, "Slot start");
  const endsAt = validSlotDate(input.endsAt, "Slot end");
  const capacity = validCapacity(input.capacity);

  if (endsAt.getTime() <= startsAt.getTime()) {
    throw new PongalConfigError("Slot end must be later than slot start");
  }

  const eventDate = indiaDateKey(event.eventDate);

  if (
    indiaDateKey(startsAt) !== eventDate ||
    indiaDateKey(endsAt) !== eventDate
  ) {
    throw new PongalConfigError(
      "Collection slots must fall on the Pongal event date in India"
    );
  }

  const isActive = input.isActive === undefined ? true : input.isActive;

  if (typeof isActive !== "boolean") {
    throw new PongalConfigError("isActive must be true or false");
  }

  return prisma.pongalSlot.create({
    data: {
      eventId: event.id,
      companyId: user.companyId,
      outletId,
      startsAt,
      endsAt,
      capacity,
      isActive
    }
  });
}

export async function updatePongalSlot(
  user: PongalConfigUser,
  slotId: string,
  input: {
    startsAt?: unknown;
    endsAt?: unknown;
    capacity?: unknown;
    isActive?: unknown;
  },
  eventId?: string
) {
  const event = await activeEvent(user.companyId, eventId);

  const existing = await prisma.pongalSlot.findFirst({
    where: {
      id: slotId,
      eventId: event.id,
      companyId: user.companyId
    }
  });

  if (!existing) {
    throw new PongalConfigError("Pongal collection slot not found", 404);
  }

  await assertOutletAccess(user, existing.outletId);

  const startsAt =
    input.startsAt === undefined
      ? existing.startsAt
      : validSlotDate(input.startsAt, "Slot start");

  const endsAt =
    input.endsAt === undefined
      ? existing.endsAt
      : validSlotDate(input.endsAt, "Slot end");

  const capacity =
    input.capacity === undefined
      ? existing.capacity
      : validCapacity(input.capacity);

  const isActive =
    input.isActive === undefined ? existing.isActive : input.isActive;

  if (typeof isActive !== "boolean") {
    throw new PongalConfigError("isActive must be true or false");
  }

  if (endsAt.getTime() <= startsAt.getTime()) {
    throw new PongalConfigError("Slot end must be later than slot start");
  }

  const eventDate = indiaDateKey(event.eventDate);

  if (
    indiaDateKey(startsAt) !== eventDate ||
    indiaDateKey(endsAt) !== eventDate
  ) {
    throw new PongalConfigError(
      "Collection slots must fall on the Pongal event date in India"
    );
  }

  if (capacity < existing.reservedQuantity) {
    throw new PongalConfigError(
      `Capacity cannot be lower than the ${existing.reservedQuantity} already reserved`
    );
  }

  const timeChanged =
    startsAt.getTime() !== existing.startsAt.getTime() ||
    endsAt.getTime() !== existing.endsAt.getTime();

  if (timeChanged) {
    const bookingCount = await prisma.pongalBooking.count({
      where: {
        slotId: existing.id,
        eventId: event.id,
        companyId: user.companyId
      }
    });

    if (bookingCount > 0) {
      throw new PongalConfigError(
        "Collection times cannot change after bookings exist"
      );
    }
  }

  if (
    startsAt.getTime() === existing.startsAt.getTime() &&
    endsAt.getTime() === existing.endsAt.getTime() &&
    capacity === existing.capacity &&
    isActive === existing.isActive
  ) {
    throw new PongalConfigError("No collection slot changes were provided");
  }

  return prisma.pongalSlot.update({
    where: { id: existing.id },
    data: {
      startsAt,
      endsAt,
      capacity,
      isActive
    }
  });
}


export async function createPongalEvent(
  user: PongalConfigUser,
  input: {
    name?: unknown;
    slug?: unknown;
    eventDate?: unknown;
    bookingOpenDate?: unknown;
    bookingCloseDate?: unknown;
    dailyLimit?: unknown;
  }
) {
  if (!canAccessAnyOutlet(user.role)) {
    throw new PongalConfigError(
      "Only OWNER or ADMIN can create Pongal events",
      403
    );
  }

  const name = requiredText(input.name, "Event name");
  const slug = requiredText(input.slug, "Event slug");
  const eventDate = validDate(input.eventDate, "Event date");
  const bookingOpenDate = validDate(
    input.bookingOpenDate,
    "Booking opening date"
  );
  const bookingCloseDate = validDate(
    input.bookingCloseDate,
    "Booking closing date"
  );

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new PongalConfigError(
      "Event slug must contain lowercase letters, numbers and single hyphens only"
    );
  }

  if (
    bookingOpenDate.getTime() > bookingCloseDate.getTime() ||
    bookingCloseDate.getTime() > eventDate.getTime()
  ) {
    throw new PongalConfigError(
      "Booking dates must be ordered: opening date, closing date, then event date"
    );
  }

  const existing = await prisma.pongalEvent.findUnique({
    where: { slug },
    select: { id: true }
  });

  if (existing) {
    throw new PongalConfigError("An event with this slug already exists", 409);
  }

  try {
    return await prisma.pongalEvent.create({
      data: {
        companyId: user.companyId,
        name,
        slug,
        eventDate,
        bookingOpenDate,
        bookingCloseDate,
        dailyLimit: optionalDailyLimit(input.dailyLimit),
        isActive: true
      }
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new PongalConfigError(
        "An event with this slug already exists",
        409
      );
    }

    throw error;
  }
}
