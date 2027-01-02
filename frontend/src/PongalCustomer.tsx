import { openCheckout } from "./services/razorpay";
import {
  getBookingStatus,
  getPongalPaymentConfig,
  startBookingPayment,
  verifyBookingPayment,
} from "./services/pongal-public";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "./services/api";
import {
  createPongalBooking,
  getPongalEvent,
  getPongalMenu,
  getPongalOutlets,
  getPongalSlots,
  type PongalBooking,
  type PongalEvent,
  type PongalMenuItem,
  type PongalOutlet,
  type PongalSlot,
} from "./services/pongal-public";
import "./PongalCustomer.css";

type Props = {
  slug: string;
};

function money(value: number | string): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value));
}

function dateLabel(value: string): string {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

function timeLabel(value: string): string {
  return new Date(value).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

function isValidPhone(value: string): boolean {
  const normalized = value.replace(/[\s()-]/g, "");

  return (
    /^[6-9]\d{9}$/.test(normalized) ||
    /^\+[1-9]\d{7,14}$/.test(normalized)
  );
}

export default function PongalCustomer({ slug }: Props) {
  const [event, setEvent] = useState<PongalEvent | null>(null);
  const [outlets, setOutlets] = useState<PongalOutlet[]>([]);
  const [outletId, setOutletId] = useState("");
  const [menu, setMenu] = useState<PongalMenuItem[]>([]);
  const [slots, setSlots] = useState<PongalSlot[]>([]);
  const [slotId, setSlotId] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [booking, setBooking] = useState<PongalBooking | null>(null);
  const [loading, setLoading] = useState(true);
  const [outletLoading, setOutletLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const requestIdRef = useRef("");
  // Kept apart from requestIdRef, which the form clears when the outlet or cart changes.
  const bookingKeyRef = useRef("");
  const [canPayOnline, setCanPayOnline] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payMessage, setPayMessage] = useState("");
  const savedKey = `pongal_booking_${slug}`;

  // After a reload, bring back this browser's booking and its latest status.
  useEffect(() => {
    let cancelled = false;
    getPongalPaymentConfig(slug)
      .then((config) => !cancelled && setCanPayOnline(config.enabled))
      .catch(() => {});
    try {
      const saved = JSON.parse(sessionStorage.getItem(savedKey) || "null");
      if (saved?.id && saved?.clientRequestId) {
        bookingKeyRef.current = saved.clientRequestId;
        getBookingStatus(slug, saved.id, saved.clientRequestId)
          .then((found) => !cancelled && setBooking(found))
          .catch(() => {});
      }
    } catch {
      // Storage can be blocked; booking still works without it.
    }
    return () => {
      cancelled = true;
    };
  }, [slug, savedKey]);

  async function payNow(purpose: "advance" | "balance") {
    if (!booking || paying) return;
    const clientRequestId = bookingKeyRef.current;
    setPaying(true);
    setPayMessage("");
    try {
      const start = await startBookingPayment(slug, booking.id, clientRequestId, purpose);
      const proof = await openCheckout(start, {
        description: `Pongal booking ${booking.reference}`,
        name: customerName,
        phone: customerPhone,
      });
      const result = await verifyBookingPayment(slug, booking.id, clientRequestId, proof);
      setPayMessage(
        result.needsRefund
          ? "We received the money but could not apply it to this booking. Please contact the outlet with your reference."
          : "Payment received and verified."
      );
    } catch (err) {
      setPayMessage(err instanceof Error ? err.message : "Payment did not complete.");
    }
    try {
      setBooking(await getBookingStatus(slug, booking.id, clientRequestId));
    } catch {
      // The old status stays on screen.
    }
    setPaying(false);
  }

  function newBooking() {
    try {
      sessionStorage.removeItem(savedKey);
    } catch {
      // Nothing was saved.
    }
    requestIdRef.current = "";
    setPayMessage("");
    setQuantities({});
    setBooking(null);
  }

  useEffect(() => {
    let cancelled = false;

    async function loadInitialData() {
      setLoading(true);
      setError("");

      try {
        const [eventData, outletData] = await Promise.all([
          getPongalEvent(slug),
          getPongalOutlets(slug),
        ]);

        if (cancelled) return;

        setEvent(eventData);
        setOutlets(outletData);

        if (outletData.length > 0) {
          setOutletId(outletData[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Unable to load Pongal event."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadInitialData();

    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    if (!outletId) {
      setMenu([]);
      setSlots([]);
      return;
    }

    let cancelled = false;

    async function loadOutletData() {
      setOutletLoading(true);
      setError("");
      setMenu([]);
      setSlots([]);
      setSlotId("");
      setQuantities({});
      requestIdRef.current = "";

      try {
        const [menuData, slotData] = await Promise.all([
          getPongalMenu(slug, outletId),
          getPongalSlots(slug, outletId),
        ]);

        if (cancelled) return;

        setMenu(menuData);
        setSlots(slotData);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Unable to load outlet details."
          );
        }
      } finally {
        if (!cancelled) setOutletLoading(false);
      }
    }

    void loadOutletData();

    return () => {
      cancelled = true;
    };
  }, [slug, outletId]);

  const cart = useMemo(
    () =>
      menu
        .filter((item) => (quantities[item.id] ?? 0) > 0)
        .map((item) => ({
          menuItemId: item.id,
          name: item.name,
          quantity: quantities[item.id],
          price: Number(item.price),
        })),
    [menu, quantities]
  );

  const total = cart.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0
  );

  const advance = Math.floor((Math.round(total * 100) + 1) / 2) / 100;
  const balance = total - advance;
  const selectedSlot = slots.find((slot) => slot.id === slotId);

  function updateQuantity(itemId: string, next: number) {
    requestIdRef.current = "";
    setQuantities((current) => ({
      ...current,
      [itemId]: Math.max(0, Math.min(100, next)),
    }));
  }

  async function submitBooking(eventObject: React.FormEvent<HTMLFormElement>) {
    eventObject.preventDefault();

    if (!outletId || !slotId || cart.length === 0) {
      setError("Choose an outlet, collection slot and at least one menu item.");
      return;
    }

    if (!customerName.trim() || !customerPhone.trim()) {
      setError("Enter your name and phone number.");
      return;
    }

    if (!isValidPhone(customerPhone)) {
      setError("Enter a valid Indian mobile number or international phone number.");
      return;
    }

    setSubmitting(true);
    setError("");

    if (!requestIdRef.current) {
      requestIdRef.current = crypto.randomUUID();
    }

    try {
      const result = await createPongalBooking(slug, {
        outletId,
        slotId,
        clientRequestId: requestIdRef.current,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        items: cart.map((item) => ({
          menuItemId: item.menuItemId,
          quantity: item.quantity,
        })),
      });

      setBooking(result.data);
      bookingKeyRef.current = requestIdRef.current;
      try {
        sessionStorage.setItem(
          savedKey,
          JSON.stringify({ id: result.data.id, clientRequestId: requestIdRef.current })
        );
      } catch {
        // Only reload recovery is lost.
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Unable to submit booking. Please retry."
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <main className="pongal-customer"><p>Loading Pongal event...</p></main>;
  }

  if (error && !event) {
    return (
      <main className="pongal-customer">
        <section className="pc-card pc-message">
          <h1>Pongal bookings</h1>
          <p className="pc-error">{error}</p>
          <p>Please check the event link or contact the outlet.</p>
        </section>
      </main>
    );
  }

  if (!event) return null;

  if (booking) {
    return (
      <main className="pongal-customer">
        <section className="pc-card pc-confirmation">
          <div className="pc-brand">TABLETURN · PONGAL</div>
          <div className="pc-success-mark" aria-hidden="true">&#10003;</div>
          <h1>Booking request received</h1>
          <p>Your booking request has been recorded. Booking status: {booking.status.replaceAll("_", " ")}.</p>

          <div className="pc-reference">
            <span>Booking reference</span>
            <strong>{booking.reference}</strong>
          </div>

          <div className="pc-summary-row">
            <span>Pickup outlet</span>
            <strong>{booking.outlet.name} ({booking.outlet.code})</strong>
          </div>

          <div className="pc-summary-row">
            <span>Pickup time</span>
            <strong>
              {new Date(booking.slot.startsAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })}
              {" - "}
              {new Date(booking.slot.endsAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })}
            </strong>
          </div>

          <div className="pc-payment-status">
            <strong>Advance payment: {booking.advancePaymentStatus.replaceAll("_", " ")}</strong>
            {booking.advancePaymentStatus !== "PAID" ? (
              <p>
                {booking.status !== "PENDING_PAYMENT"
                  ? "This booking can no longer be paid."
                  : canPayOnline
                    ? "Pay the advance to confirm your booking."
                    : "Your booking is not confirmed as paid. Please pay the advance at the outlet."}
              </p>
            ) : (
              <p>
                {booking.balancePaymentStatus === "PAID"
                  ? "Fully paid."
                  : "Advance received. The balance can be paid online or at the outlet."}
              </p>
            )}
            {canPayOnline && booking.status === "PENDING_PAYMENT" && (
              <button type="button" className="pc-choice" disabled={paying} onClick={() => void payNow("advance")}>
                <strong>{paying ? "Please wait..." : `Pay advance ${money(booking.advanceAmount)}`}</strong>
                <span>Razorpay test mode</span>
              </button>
            )}
            {canPayOnline && booking.status === "CONFIRMED" && booking.balancePaymentStatus !== "PAID" && (
              <button type="button" className="pc-choice" disabled={paying} onClick={() => void payNow("balance")}>
                <strong>{paying ? "Please wait..." : `Pay balance ${money(booking.balanceAmount)}`}</strong>
                <span>Razorpay test mode</span>
              </button>
            )}
            {payMessage && <p role="status">{payMessage}</p>}
          </div>

          <div className="pc-summary-row">
            <span>Total amount</span>
            <strong>{money(booking.totalAmount)}</strong>
          </div>
          <div className="pc-summary-row">
            <span>50% advance due</span>
            <strong>{money(booking.advanceAmount)}</strong>
          </div>
          <div className="pc-summary-row">
            <span>Remaining balance</span>
            <strong>{money(booking.balanceAmount)}</strong>
          </div>

          <h3>Items reserved</h3>
          {booking.items.map((item) => (
            <div className="pc-summary-row" key={item.id}>
              <span>{item.itemName} × {item.quantity}</span>
              <strong>{money(item.lineTotal)}</strong>
            </div>
          ))}

          {booking.status === "PENDING_PAYMENT" && booking.reservationExpiresAt && (
            <>
              <p className="pc-expiry">
                Reservation expiry: {new Date(booking.reservationExpiresAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
              </p>
              <p className="pc-expiry">
                If the advance payment is not completed before this deadline, your reservation will expire and the reserved slot quantity will be released.
              </p>
            </>
          )}

          <p className="pc-note">
            Keep your booking reference for future communication.
          </p>
          <button type="button" className="pc-choice" disabled={paying} onClick={newBooking}>
            <strong>Make another booking</strong>
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="pongal-customer">
      <header className="pc-hero">
        <div className="pc-brand">TABLETURN · FESTIVE COLLECTION</div>
        <p className="pc-eyebrow">CELEBRATE THE HARVEST FESTIVAL</p>
        <h1>{event.name}</h1>
        <p className="pc-event-date">{dateLabel(event.eventDate)}</p>
        <p className="pc-intro">
          Choose your collection outlet, explore the available menu and reserve your collection slot.
        </p>
      </header>

      <div className="pc-layout">
        <section className="pc-card">
          <div className="pc-step">
            <span>01</span>
            <div>
              <h2>Select collection outlet</h2>
              <p>Choose where you would like to collect your order.</p>
            </div>
          </div>

          {outlets.length === 0 ? (
            <p>No outlets are currently available for this event.</p>
          ) : (
            <div className="pc-outlets">
              {outlets.map((outlet) => (
                <button
                  type="button"
                  key={outlet.id}
                  className={`pc-choice ${outletId === outlet.id ? "selected" : ""}`}
                  onClick={() => {
                    requestIdRef.current = "";
                    setOutletId(outlet.id);
                    setBooking(null);
                  }}
                >
                  <strong>{outlet.name}</strong>
                  <span>{outlet.code}</span>
                </button>
              ))}
            </div>
          )}

          <div className="pc-divider" />

          <div className="pc-step">
            <span>02</span>
            <div>
              <h2>Choose your menu</h2>
              <p>Menu and prices are supplied by the selected outlet.</p>
            </div>
          </div>

          {outletLoading ? (
            <p>Loading menu and collection slots...</p>
          ) : menu.length === 0 ? (
            <p>No menu items are currently available at this outlet.</p>
          ) : (
            <div className="pc-menu">
              {menu.map((item) => (
                <article className="pc-menu-item" key={item.id}>
                  <div>
                    <strong>{item.name}</strong>
                    {item.description && <p>{item.description}</p>}
                    {item.category && <small>{item.category}</small>}
                    <b>{money(item.price)}</b>
                  </div>
                  <div className="pc-quantity">
                    <button
                      type="button"
                      aria-label={`Remove one ${item.name}`}
                      disabled={!quantities[item.id]}
                      onClick={() => updateQuantity(item.id, (quantities[item.id] ?? 0) - 1)}
                    >-</button>
                    <span>{quantities[item.id] ?? 0}</span>
                    <button
                      type="button"
                      aria-label={`Add one ${item.name}`}
                      onClick={() => updateQuantity(item.id, (quantities[item.id] ?? 0) + 1)}
                    >+</button>
                  </div>
                </article>
              ))}
            </div>
          )}

          <div className="pc-divider" />

          <div className="pc-step">
            <span>03</span>
            <div>
              <h2>Choose collection time</h2>
              <p>Availability is checked by the server.</p>
            </div>
          </div>

          <div className="pc-slots">
            {slots.map((slot) => (
              <button
                type="button"
                key={slot.id}
                disabled={slot.availableQuantity <= 0}
                className={`pc-slot ${slotId === slot.id ? "selected" : ""}`}
                onClick={() => {
                  setSlotId(slot.id);
                  requestIdRef.current = "";
                }}
              >
                <strong>{timeLabel(slot.startsAt)}</strong>
                <span>
                  {slot.availableQuantity > 0
                    ? `${slot.availableQuantity} available`
                    : "Full"}
                </span>
              </button>
            ))}
          </div>
          {slots.length === 0 && !outletLoading && (
            <p>No collection slots are currently available.</p>
          )}
        </section>

        <aside className="pc-card pc-checkout">
          <div className="pc-step">
            <span>04</span>
            <div>
              <h2>Your details</h2>
              <p>Enter the contact details for this booking.</p>
            </div>
          </div>

          <form onSubmit={submitBooking}>
            <label htmlFor="pc-name">Customer name</label>
            <input
              id="pc-name"
              value={customerName}
              maxLength={120}
              onChange={(eventObject) => {
                setCustomerName(eventObject.target.value);
                requestIdRef.current = "";
              }}
              autoComplete="name"
              required
            />

            <label htmlFor="pc-phone">Phone number</label>
            <input
              id="pc-phone"
              type="tel"
              value={customerPhone}
              maxLength={30}
              onChange={(eventObject) => {
                setCustomerPhone(eventObject.target.value);
                requestIdRef.current = "";
              }}
              autoComplete="tel"
              required
            />

            <div className="pc-divider" />

            <h3>Order summary</h3>
            {cart.length === 0 ? (
              <p>Your cart is empty.</p>
            ) : (
              cart.map((item) => (
                <div className="pc-summary-row" key={item.menuItemId}>
                  <span>{item.name} × {item.quantity}</span>
                  <strong>{money(item.price * item.quantity)}</strong>
                </div>
              ))
            )}

            <div className="pc-divider" />

            <div className="pc-summary-row">
              <span>Total</span>
              <strong>{money(total)}</strong>
            </div>
            <div className="pc-summary-row">
              <span>50% advance</span>
              <strong>{money(advance)}</strong>
            </div>
            <div className="pc-summary-row">
              <span>Balance at collection</span>
              <strong>{money(balance)}</strong>
            </div>

            {selectedSlot && (
              <p className="pc-selected-slot">
                Collection: {timeLabel(selectedSlot.startsAt)} – {timeLabel(selectedSlot.endsAt)}
              </p>
            )}

            {!event.bookingOpen && (
              <p className="pc-warning">
                Online bookings are currently closed.
              </p>
            )}

            {error && <p className="pc-error" role="alert">{error}</p>}

            <button
              className="pc-submit"
              type="submit"
              disabled={
                submitting ||
                !event.bookingOpen ||
                !outletId ||
                !slotId ||
                cart.length === 0 ||
                outletLoading
              }
            >
              {submitting ? "Reserving..." : "Reserve booking"}
            </button>

            <p className="pc-note">
              Reservation is subject to server availability. Advance payment is pending; submitting this form does not make a payment.
            </p>
          </form>
        </aside>
      </div>

      <footer className="pc-footer">
        TableTurn · Pongal collection booking
      </footer>
    </main>
  );
}
