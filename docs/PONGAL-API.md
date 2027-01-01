# Pongal booking API (for the frontend)

All replies are `{ "success": true, "data": ... }` or `{ "success": false, "message": "..." }`.
Money values are decimal strings. Dates are `YYYY-MM-DD`, slots are `HH:MM` (start of a one-hour slot), India time.

## Staff API — `Authorization: Bearer <token>`, base `/api/v1/pongal`

| Method and path | Body / query | Roles |
|---|---|---|
| GET `/settings` | | all staff roles |
| PATCH `/settings` | any of `thaliPrice, advancePercent, slotLimit, dailyLimit, collectionDates[], bookingOpenDate, bookingCloseDate, slots[], outletIds[], onlineBookingEnabled, unpaidExpiryMinutes` | OWNER, ADMIN |
| GET `/availability` | `?outletId&date` | OWNER, ADMIN, MANAGER, CAPTAIN, CASHIER |
| GET `/summary` | `?outletId` (optional) | all staff roles; `money` is `null` for KITCHEN |
| GET `/bookings` | `?outletId&search` | OWNER, ADMIN, MANAGER, CAPTAIN, CASHIER |
| POST `/bookings` | `{outletId, customerName, phone, quantity, date, slot, clientRequestId?}` | OWNER, ADMIN, MANAGER, CAPTAIN, CASHIER |
| PATCH `/bookings/:id/payment` | `{ "type": "advance" \| "balance" }` | OWNER, ADMIN, MANAGER, CASHIER |
| POST `/bookings/:id/collected` | | OWNER, ADMIN, MANAGER, CASHIER |
| POST `/bookings/:id/cancel` | | OWNER, ADMIN, MANAGER |

Live event on the outlet's Socket.IO room: `pongal:updated` `{ outletId }`.

## Customer API — no login, base `/api/v1/public/pongal/:companyId`

Every route answers 404 until **Allow online booking** is ticked in Booking Setup.
No customer website screen uses it yet.

| Method and path | Body / query | Returns |
|---|---|---|
| GET `/` | | price, advance %, dates, slots, participating outlets, `closedReason` |
| GET `/availability` | `?outletId&date` | remaining places per slot |
| POST `/bookings` | `{outletId, customerName, phone, quantity, date, slot, clientRequestId}` | token, amounts, status |
| GET `/bookings/:token` | `?phone=` (must match) | that booking only |

Send the same `clientRequestId` when retrying, so a booking is never made twice.
The advance is **not** paid online: no payment gateway is connected.

## Errors

| Status | When |
|---|---|
| 400 | missing or invalid field |
| 401 | no or expired token |
| 403 | role not allowed, or another branch |
| 404 | booking / outlet not found, or online booking is off |
| 409 | booking closed or not set up, slot or day full, wrong order of payment, already cancelled |
| 429 | too many requests (public API, and 10 failed logins in 5 minutes) |

## Orders

`GET /api/v1/orders/:orderId` returns one order with its items (same company and permitted outlet only).
