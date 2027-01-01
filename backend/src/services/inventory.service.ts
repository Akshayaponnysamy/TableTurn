
import { Prisma } from "../generated/prisma/client";

type TransactionClient = Prisma.TransactionClient;

export class StockUnavailableError extends Error {
  constructor(message = "Item is out of stock or daily limit reached") {
    super(message);
    this.name = "StockUnavailableError";
  }
}

/**
 * TableTurn business day:
 * 06:00 AM IST to next day 05:59 AM IST.
 */
export function getBusinessDate(now = new Date()): Date {
  const istDate = new Date(now.getTime() + 330 * 60 * 1000);

  const year = istDate.getUTCFullYear();
  const month = istDate.getUTCMonth();
  const day = istDate.getUTCDate();

  const isBeforeBusinessStart = istDate.getUTCHours() < 6;

  const businessDate = new Date(
    Date.UTC(year, month, day - (isBeforeBusinessStart ? 1 : 0))
  );

  return businessDate;
}

/**
 * Atomically deduct stock for one outlet menu item.
 *
 * Must be called inside an existing Prisma transaction.
 */
export async function deductStock(
  tx: TransactionClient,
  outletMenuItemId: string,
  quantity: number,
  now = new Date()
): Promise<void> {
  if (!outletMenuItemId || !Number.isInteger(quantity) || quantity <= 0) {
    throw new Error("Valid inventory ID and quantity are required");
  }

  const businessDate = getBusinessDate(now);

  const updatedRows = await tx.$queryRaw<Array<{ id: string }>>`
    UPDATE "OutletMenuItem"
    SET
      "stockCount" = "stockCount" - ${quantity},

      "dailySold" = CASE
        WHEN "businessDate" < ${businessDate}::date
          THEN ${quantity}
        ELSE "dailySold" + ${quantity}
      END,

      "businessDate" = ${businessDate}::date,

      "isAvailable" = CASE
        WHEN "stockCount" - ${quantity} <= 0 THEN false
        WHEN "dailyLimit" IS NOT NULL AND
          (
            CASE
              WHEN "businessDate" < ${businessDate}::date
                THEN ${quantity}
              ELSE "dailySold" + ${quantity}
            END
          ) >= "dailyLimit"
          THEN false
        ELSE true
      END,

      "updatedAt" = NOW()

    WHERE
      "id" = ${outletMenuItemId}
      AND "stockCount" >= ${quantity}
      AND "businessDate" <= ${businessDate}::date
      -- An item switched off today stays sold out. A new business day resets it.
      AND ("businessDate" < ${businessDate}::date OR "isAvailable")
      -- On a new business day nothing has been sold yet, but the limit still applies.
      AND (
        "dailyLimit" IS NULL
        OR (
          CASE
            WHEN "businessDate" < ${businessDate}::date THEN 0
            ELSE "dailySold"
          END
        ) + ${quantity} <= "dailyLimit"
      )

    RETURNING "id"
  `;

  if (updatedRows.length !== 1) {
    throw new StockUnavailableError();
  }
}
