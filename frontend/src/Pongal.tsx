import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import "./pongal.css";
import {
  ApiError,
  addPongalBooking,
  cancelPongalBooking,
  collectPongalBooking,
  getPongalAvailability,
  getPongalBookings,
  getPongalSettings,
  getPongalSummary,
  payPongalBooking,
  savePongalSettings,
  type PongalAvailability,
  type PongalBooking,
  type PongalSettings,
  type PongalSummary,
} from "./services/api";

/* Bookings, price, limits and payments live in the backend, so every counter and
   the kitchen see the same data. This screen only displays and submits. */

type Props = {
  token: string;
  role: string;
  outlets: { id: string; name: string }[];
};

const ALL_BRANCHES = "all";
const REFRESH_MS = 15_000;

/** The backend enforces these; here they only hide controls that would fail. */
const ALLOWED = {
  book: ["OWNER", "ADMIN", "MANAGER", "CAPTAIN", "CASHIER"],
  pay: ["OWNER", "ADMIN", "MANAGER", "CASHIER"],
  cancel: ["OWNER", "ADMIN", "MANAGER"],
  setup: ["OWNER", "ADMIN"],
};

function formatMoney(amount: string | number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(amount));
}

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** "08:00" -> "8:00 AM – 9:00 AM" */
function getSlotLabel(slot: string): string {
  const [hour, minute] = slot.split(":").map(Number);
  const clock = (value: number) =>
    `${value % 12 || 12}:${String(minute).padStart(2, "0")} ${value % 24 < 12 ? "AM" : "PM"}`;
  return `${clock(hour)} – ${clock(hour + 1)}`;
}

const statusLabel = {
  BOOKED: "Booked",
  COLLECTED: "Collected",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
};

const balanceOf = (booking: PongalBooking) =>
  Number(booking.totalAmount) - Number(booking.advanceAmount);

const newRequestId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const errorText = (reason: unknown) =>
  reason instanceof Error ? reason.message : "Something went wrong.";

export default function Pongal({ token, role, outlets }: Props) {
  const canBook = ALLOWED.book.includes(role);
  const canPay = ALLOWED.pay.includes(role);
  const canCancel = ALLOWED.cancel.includes(role);
  const canSetup = ALLOWED.setup.includes(role);

  const [settings, setSettings] = useState<PongalSettings | null>(null);
  const [bookings, setBookings] = useState<PongalBooking[]>([]);
  const [summary, setSummary] = useState<PongalSummary | null>(null);
  const [availability, setAvailability] = useState<PongalAvailability | null>(null);
  const [loadError, setLoadError] = useState("");

  const [chosenBranch, setSelectedBranch] = useState(ALL_BRANCHES);
  const [chosenDate, setChosenDate] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [chosenSlot, setChosenSlot] = useState("");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState({ text: "", isError: false });
  const [busy, setBusy] = useState(false);
  // Only the fields the user has edited, so saving cannot undo other changes.
  const [draft, setDraft] = useState<Partial<Record<keyof PongalSettings, string | string[] | boolean>>>({});
  const [selectedId, setSelectedId] = useState("");
  const [activeTab, setActiveTab] = useState<"booking" | "bookings" | "kitchen">(
    canBook ? "booking" : "kitchen",
  );

  // A retry of the same booking re-uses its id, so it cannot be saved twice.
  const requestRef = useRef({ signature: "", id: "" });
  const sequenceRef = useRef(0);

  const selectedBranch =
    outlets.length === 1
      ? outlets[0].id
      : outlets.some((outlet) => outlet.id === chosenBranch)
        ? chosenBranch
        : ALL_BRANCHES;
  const oneBranch = selectedBranch === ALL_BRANCHES ? undefined : selectedBranch;

  const date =
    settings?.collectionDates.includes(chosenDate)
      ? chosenDate
      : settings?.collectionDates[0] ?? "";

  const refresh = useCallback(async () => {
    const sequence = ++sequenceRef.current;

    try {
      const nextSettings = await getPongalSettings(token);
      const nextDate = nextSettings.collectionDates.includes(chosenDate)
        ? chosenDate
        : nextSettings.collectionDates[0];
      const [nextSummary, nextBookings, nextAvailability] = await Promise.all([
        getPongalSummary(token, oneBranch),
        canBook ? getPongalBookings(token, oneBranch) : Promise.resolve([]),
        canBook && oneBranch
          ? getPongalAvailability(token, oneBranch, nextDate)
          : Promise.resolve(null),
      ]);

      // An older, slower answer must not replace a newer one.
      if (sequence !== sequenceRef.current) return;
      setSettings(nextSettings);
      setSummary(nextSummary);
      setBookings(nextBookings);
      setAvailability(nextAvailability);
      setLoadError("");
    } catch (reason) {
      if (sequence === sequenceRef.current) setLoadError(errorText(reason));
    }
  }, [token, oneBranch, chosenDate, canBook]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const tell = (text: string) => setNotice({ text, isError: false });
  const fail = (reason: unknown) => setNotice({ text: errorText(reason), isError: true });

  /** Runs one write at a time, then reloads what the server now holds. */
  async function act(run: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice({ text: "", isError: false });
    try {
      await run();
    } catch (reason) {
      fail(reason);
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  const price = Number(settings?.thaliPrice ?? 0);
  const totalAmount = price * quantity;
  const advanceAmount = Math.round(totalAmount * (settings?.advancePercent ?? 0)) / 100;
  const balanceAmount = totalAmount - advanceAmount;

  const slots = availability?.slots ?? [];
  const slot =
    chosenSlot ||
    slots.find((item) => item.remaining >= quantity)?.slot ||
    settings?.slots[0] ||
    "";
  const remaining = slots.find((item) => item.slot === slot)?.remaining ?? 0;
  const closedReason = availability?.closedReason ?? null;
  const canSubmit = !!availability && !closedReason && remaining >= quantity && !busy;

  const term = search.trim().toLowerCase();
  const filteredBookings = term
    ? bookings.filter(
        (booking) =>
          booking.customerName.toLowerCase().includes(term) ||
          booking.phone.includes(term) ||
          booking.token.toLowerCase().includes(term),
      )
    : bookings;

  const selectedBooking = bookings.find((booking) => booking.id === selectedId) ?? null;

  const reportSlots = (settings?.slots ?? []).map((id) => {
    const found = summary?.slots.find((item) => item.date === date && item.slot === id);
    return {
      id,
      bookingCount: found?.bookings ?? 0,
      thaliCount: found?.thalis ?? 0,
    };
  });
  const reportThalis = reportSlots.reduce((sum, item) => sum + item.thaliCount, 0);
  const reportBookings = reportSlots.reduce((sum, item) => sum + item.bookingCount, 0);

  const currentBranchName =
    selectedBranch === ALL_BRANCHES
      ? `All ${outlets.length} Branches`
      : outlets.find((outlet) => outlet.id === selectedBranch)?.name ?? "Branch";

  function createBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!oneBranch) return;

    if (!/^[6-9]\d{9}$/.test(phone)) {
      fail(new Error("Please enter a valid 10-digit Indian mobile number."));
      return;
    }

    void act(async () => {
      const booking = {
        outletId: oneBranch,
        customerName: customerName.trim(),
        phone,
        quantity,
        date,
        slot,
      };
      const signature = JSON.stringify(booking);
      if (requestRef.current.signature !== signature) {
        requestRef.current = { signature, id: newRequestId() };
      }

      try {
        const created = await addPongalBooking(token, {
          ...booking,
          clientRequestId: requestRef.current.id,
        });
        requestRef.current = { signature: "", id: "" };
        setBookings((previous) => [created, ...previous.filter((b) => b.id !== created.id)]);
        setSelectedId(created.id);
        setCustomerName("");
        setPhone("");
        setQuantity(1);
        setChosenSlot("");
        tell(`Booking ${created.token} created for ${created.outlet.name}.`);
        setActiveTab("bookings");
      } catch (reason) {
        if (reason instanceof ApiError && reason.status === 0) {
          throw new Error("No reply from the server. Press Create Booking again; it will not be saved twice.");
        }
        throw reason;
      }
    });
  }

  function updatePayment(booking: PongalBooking, type: "advance" | "balance") {
    void act(async () => {
      await payPongalBooking(token, booking.id, type);
      tell(
        type === "advance"
          ? "Advance payment marked as received."
          : "Balance payment marked as received.",
      );
    });
  }

  function collectBooking(booking: PongalBooking) {
    if (!booking.balancePaidAt && !window.confirm("The balance is still pending. Mark as collected anyway?")) {
      return;
    }
    void act(async () => {
      await collectPongalBooking(token, booking.id);
      tell(`${booking.token} marked as collected.`);
    });
  }

  function cancelBooking(booking: PongalBooking) {
    const paid = booking.advancePaidAt
      ? "\n\nThe advance was already received. Any refund has to be handled by staff."
      : "";
    if (!window.confirm(`Cancel booking ${booking.token}?${paid}`)) return;

    void act(async () => {
      await cancelPongalBooking(token, booking.id);
      tell(`${booking.token} cancelled.`);
    });
  }

  function printBooking(booking: PongalBooking) {
    setSelectedId(booking.id);
    window.setTimeout(() => window.print(), 150);
  }

  function exportBookings() {
    const header = [
      "Token", "Customer", "Phone", "Branch", "Quantity", "Collection Date", "Collection Slot",
      "Status", "Total", "Advance", "Advance Paid", "Balance", "Balance Paid",
    ];
    const rows = filteredBookings.map((booking) => [
      booking.token,
      booking.customerName,
      booking.phone,
      booking.outlet.name,
      booking.quantity,
      booking.collectionDate,
      getSlotLabel(booking.slot),
      statusLabel[booking.status],
      Number(booking.totalAmount),
      Number(booking.advanceAmount),
      booking.advancePaidAt ? "Yes" : "No",
      balanceOf(booking),
      booking.balancePaidAt ? "Yes" : "No",
    ]);
    // A leading = + - @ would run as a formula when opened in a spreadsheet.
    const cell = (value: string | number) => {
      const text = String(value);
      const safe = typeof value === "string" && /^[=+\-@]/.test(text) ? `'${text}` : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csv = [header, ...rows].map((row) => row.map(cell).join(",")).join("\n");

    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `pongal-bookings-${currentBranchName.replace(/\W+/g, "-").toLowerCase()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  /* ---- Setup (price, advance, limits, dates, branches) ---- */

  const field = (key: "thaliPrice" | "advancePercent" | "slotLimit" | "dailyLimit" | "unpaidExpiryMinutes" | "bookingOpenDate" | "bookingCloseDate") =>
    (draft[key] as string | undefined) ?? String(settings?.[key] ?? "");
  const edit = (key: keyof PongalSettings, value: string | string[] | boolean) =>
    setDraft((previous) => ({ ...previous, [key]: value }));

  const branchIds = (draft.outletIds as string[] | undefined) ?? settings?.outletIds ?? [];
  const collectionDate =
    (draft.collectionDates as string[] | undefined)?.[0] ?? settings?.collectionDates[0] ?? "";
  const online = (draft.onlineBookingEnabled as boolean | undefined) ?? settings?.onlineBookingEnabled ?? false;

  function saveSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const numbers = ["thaliPrice", "advancePercent", "slotLimit", "dailyLimit", "unpaidExpiryMinutes"];
    const changes = Object.fromEntries(
      Object.entries(draft).map(([key, value]) => [
        key,
        numbers.includes(key) ? (value === "" ? null : Number(value)) : value,
      ]),
    ) as Partial<PongalSettings>;

    void act(async () => {
      await savePongalSettings(token, changes);
      setDraft({});
      tell("Booking setup saved.");
    });
  }

  const numberInput = (
    key: "thaliPrice" | "advancePercent" | "slotLimit" | "dailyLimit" | "unpaidExpiryMinutes",
    label: string,
    props: { min: number; max: number; step?: string },
  ) => (
    <label>
      {label}
      <input
        type="number"
        {...props}
        value={field(key)}
        placeholder="Not set"
        onChange={(event) => edit(key, event.target.value)}
      />
    </label>
  );

  const paymentBadge = (paid: string | null) => (
    <span className={paid ? "pongal-payment-paid" : "pongal-payment-pending"}>
      {paid ? "Paid" : "Pending"}
    </span>
  );

  return (
    <div className="pongal-page">
      <div className="pongal-hero">
        <div>
          <span className="pongal-eyebrow">SHREE ANNAPOORNA FOODS</span>
          <h1>Pongal Special Thali</h1>
          <p>Special Pongal collection bookings · {outlets.length} Branches</p>

          {settings && (
            <div className="pongal-event-details">
              <span>Event: {formatDate(settings.collectionDates[0])}</span>
              <span>Advance booking: {formatDate(settings.bookingOpenDate)} onwards</span>
            </div>
          )}
        </div>

        <div className="pongal-hero-icon" aria-hidden="true">
          🌾
        </div>
      </div>

      {/* BRANCH SELECTOR */}

      <section className="pongal-panel">
        <div className="pongal-panel-heading">
          <div>
            <h2>Branch Selection</h2>
            <p>Select a branch to manage its Pongal bookings.</p>
          </div>

          <span className="pongal-branch-tag">{currentBranchName}</span>
        </div>

        <select
          className="pongal-branch-select"
          value={selectedBranch}
          onChange={(event) => {
            setSelectedBranch(event.target.value);
            setBookings([]);
            setSummary(null);
            setAvailability(null);
            setSelectedId("");
            setChosenSlot("");
            setSearch("");
            setNotice({ text: "", isError: false });
          }}
        >
          {outlets.length !== 1 && (
            <option value={ALL_BRANCHES}>All {outlets.length} Branches – Combined View</option>
          )}
          {outlets.map((outlet) => (
            <option key={outlet.id} value={outlet.id}>
              {outlet.name}
            </option>
          ))}
        </select>
      </section>

      {/* STATISTICS */}

      <div className="pongal-stats">
        <div className="pongal-stat">
          <span>Total bookings</span>
          <strong>{summary?.bookings ?? "—"}</strong>
        </div>

        <div className="pongal-stat">
          <span>Total thalis</span>
          <strong>{summary?.thalis ?? "—"}</strong>
        </div>

        <div className="pongal-stat">
          <span>Advance received</span>
          <strong>{summary?.money ? formatMoney(summary.money.advanceReceived) : "—"}</strong>
        </div>

        <div className="pongal-stat">
          <span>Pending balance</span>
          <strong>{summary?.money ? formatMoney(summary.money.pendingBalance) : "—"}</strong>
        </div>
      </div>

      {/* TABS */}

      <div className="pongal-tabs">
        {canBook && (
          <>
            <button
              className={activeTab === "booking" ? "active" : ""}
              onClick={() => setActiveTab("booking")}
            >
              New Booking
            </button>

            <button
              className={activeTab === "bookings" ? "active" : ""}
              onClick={() => setActiveTab("bookings")}
            >
              Booking List
            </button>
          </>
        )}

        <button
          className={activeTab === "kitchen" ? "active" : ""}
          onClick={() => setActiveTab("kitchen")}
        >
          Kitchen Report
        </button>
      </div>

      {loadError && (
        <div className="pongal-notice error" role="alert">
          {loadError}
        </div>
      )}

      {notice.text && (
        <div className={`pongal-notice${notice.isError ? " error" : ""}`} role="status">
          {notice.text}
        </div>
      )}

      {/* NEW BOOKING */}

      {activeTab === "booking" && canBook && (
        <div className="pongal-content-grid">
          <section className="pongal-panel">
            <div className="pongal-panel-heading">
              <div>
                <h2>Create Pongal Booking</h2>
                <p>Enter customer and collection details.</p>
              </div>

              <span className="pongal-branch-tag">{currentBranchName}</span>
            </div>

            {!oneBranch && (
              <div className="pongal-booking-closed">
                <strong>Select an individual branch.</strong>
                <p>
                  All Branches is a combined reporting view. Select a
                  specific branch before creating a booking.
                </p>
              </div>
            )}

            {closedReason && (
              <div className="pongal-booking-closed">
                <strong>Booking is not available.</strong>
                <p>{closedReason}</p>
              </div>
            )}

            <form onSubmit={createBooking} className="pongal-form">
              <label>
                Customer name
                <input
                  value={customerName}
                  onChange={(event) => {
                    setCustomerName(event.target.value);
                    setChosenSlot(slot);
                  }}
                  placeholder="Enter customer name"
                  maxLength={80}
                  required
                />
              </label>

              <label>
                Mobile number
                <input
                  value={phone}
                  onChange={(event) =>
                    setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))
                  }
                  placeholder="10-digit mobile number"
                  inputMode="numeric"
                  maxLength={10}
                  required
                />
              </label>

              <label>
                Number of thalis
                <input
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  value={quantity}
                  onChange={(event) =>
                    setQuantity(Math.min(100, Math.max(1, Math.floor(Number(event.target.value)))))
                  }
                  required
                />
              </label>

              <label>
                Collection time
                <select value={slot} onChange={(event) => setChosenSlot(event.target.value)}>
                  {(settings?.slots ?? []).map((id) => {
                    const left = slots.find((item) => item.slot === id)?.remaining;
                    return (
                      <option key={id} value={id}>
                        {getSlotLabel(id)}
                        {left === undefined || closedReason ? "" : left ? ` · ${left} left` : " · Full / over"}
                      </option>
                    );
                  })}
                </select>
              </label>

              {(settings?.collectionDates.length ?? 0) > 1 && (
                <label>
                  Collection date
                  <select value={date} onChange={(event) => setChosenDate(event.target.value)}>
                    {settings?.collectionDates.map((value) => (
                      <option key={value} value={value}>
                        {formatDate(value)}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div className="pongal-price-box">
                <div>
                  <span>Thali price</span>
                  <strong>{formatMoney(price)}</strong>
                </div>

                <div>
                  <span>Quantity</span>
                  <strong>{quantity}</strong>
                </div>

                <div>
                  <span>Total amount</span>
                  <strong>{formatMoney(totalAmount)}</strong>
                </div>

                <div>
                  <span>{settings?.advancePercent ?? 0}% advance</span>
                  <strong>{formatMoney(advanceAmount)}</strong>
                </div>

                <div>
                  <span>Balance at collection</span>
                  <strong>{formatMoney(balanceAmount)}</strong>
                </div>
              </div>

              {availability && !closedReason && remaining < quantity && (
                <p className="pongal-small-note">
                  Only {remaining} place(s) left in this time slot.
                </p>
              )}

              <button className="pongal-primary-button" type="submit" disabled={!canSubmit}>
                {busy ? "Saving…" : "Create Booking"}
              </button>
            </form>
          </section>

          <aside className="pongal-panel pongal-price-settings">
            {canSetup && (
              <>
                <h2>Booking Setup</h2>
                <p>
                  Enter the values approved by the client. Booking stays closed
                  until price, advance and both limits are saved and at least one
                  branch is ticked.
                </p>

                <form onSubmit={saveSetup} className="pongal-price-settings">
                  {numberInput("thaliPrice", "Approved price per thali (₹)", { min: 0.01, max: 100000, step: "0.01" })}
                  {numberInput("advancePercent", "Advance payment (%)", { min: 0, max: 100 })}
                  {numberInput("slotLimit", "Limit per time slot (thalis, per branch)", { min: 0, max: 100000 })}
                  {numberInput("dailyLimit", "Daily limit (thalis, per branch)", { min: 0, max: 1000000 })}

                  <label>
                    Booking opens
                    <input
                      type="date"
                      value={field("bookingOpenDate")}
                      onChange={(event) => edit("bookingOpenDate", event.target.value)}
                      required
                    />
                  </label>

                  <label>
                    Booking closes
                    <input
                      type="date"
                      value={field("bookingCloseDate")}
                      onChange={(event) => edit("bookingCloseDate", event.target.value)}
                      required
                    />
                  </label>

                  <label>
                    Collection date
                    <input
                      type="date"
                      value={collectionDate}
                      onChange={(event) => edit("collectionDates", [event.target.value])}
                      required
                    />
                  </label>

                  <fieldset className="pongal-branches">
                    <legend>Branches taking bookings</legend>
                    {outlets.map((outlet) => (
                      <label key={outlet.id}>
                        <input
                          type="checkbox"
                          checked={branchIds.includes(outlet.id)}
                          onChange={(event) =>
                            edit(
                              "outletIds",
                              event.target.checked
                                ? [...branchIds, outlet.id]
                                : branchIds.filter((value) => value !== outlet.id),
                            )
                          }
                        />
                        {outlet.name}
                      </label>
                    ))}
                  </fieldset>

                  <fieldset className="pongal-branches">
                    <legend>Customer website</legend>
                    <label>
                      <input
                        type="checkbox"
                        checked={online}
                        onChange={(event) => edit("onlineBookingEnabled", event.target.checked)}
                      />
                      Allow online booking requests
                    </label>
                  </fieldset>

                  {online &&
                    numberInput("unpaidExpiryMinutes", "Release unpaid online bookings after (minutes)", { min: 5, max: 10080 })}

                  <button
                    className="pongal-secondary-button"
                    type="submit"
                    disabled={busy || Object.keys(draft).length === 0}
                  >
                    Save setup
                  </button>
                </form>
              </>
            )}

            <div className="pongal-info-note">
              <strong>Payment process</strong>
              <p>
                The server calculates the advance and balance. Staff mark
                payments as received; no online payment gateway is connected.
              </p>
            </div>

            <div className="pongal-info-note">
              <strong>Kitchen preparation</strong>
              <p>Bookings are grouped by collection hour for the selected branch.</p>
            </div>
          </aside>
        </div>
      )}

      {/* BOOKING LIST */}

      {activeTab === "bookings" && canBook && (
        <section className="pongal-panel">
          <div className="pongal-panel-heading pongal-list-heading">
            <div>
              <h2>Pongal Booking List</h2>
              <p>
                {currentBranchName} · {filteredBookings.length} bookings
              </p>
            </div>

            <button className="pongal-secondary-button" onClick={exportBookings}>
              Export CSV
            </button>
          </div>

          <input
            className="pongal-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by customer, phone or token..."
          />

          <div className="pongal-table-wrap">
            <table className="pongal-table">
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Customer</th>
                  <th>Phone</th>
                  {!oneBranch && <th>Branch</th>}
                  <th>Quantity</th>
                  <th>Collection</th>
                  <th>Status</th>
                  <th>Total</th>
                  <th>Advance</th>
                  <th>Balance</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredBookings.map((booking) => (
                  <tr key={booking.id}>
                    <td>
                      <strong>{booking.token}</strong>
                    </td>
                    <td>{booking.customerName}</td>
                    <td>{booking.phone}</td>
                    {!oneBranch && <td>{booking.outlet.name}</td>}
                    <td>{booking.quantity}</td>
                    <td>{getSlotLabel(booking.slot)}</td>
                    <td>{statusLabel[booking.status]}</td>
                    <td>{formatMoney(booking.totalAmount)}</td>
                    <td>{paymentBadge(booking.advancePaidAt)}</td>
                    <td>{paymentBadge(booking.balancePaidAt)}</td>
                    <td>
                      <div className="pongal-actions">
                        <button onClick={() => setSelectedId(booking.id)}>View</button>
                        <button onClick={() => printBooking(booking)}>Print</button>
                        {canCancel && booking.status === "BOOKED" && (
                          <button
                            className="pongal-delete-button"
                            disabled={busy}
                            onClick={() => cancelBooking(booking)}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}

                {filteredBookings.length === 0 && (
                  <tr>
                    <td colSpan={oneBranch ? 10 : 11} className="pongal-empty">
                      No Pongal bookings found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {selectedBooking && (
            <div className="pongal-booking-detail">
              <div className="pongal-panel-heading">
                <div>
                  <h3>Booking: {selectedBooking.token}</h3>
                  <p>{selectedBooking.customerName}</p>
                </div>

                <button className="pongal-close-button" onClick={() => setSelectedId("")}>
                  Close
                </button>
              </div>

              <div className="pongal-detail-grid">
                <span>Phone</span>
                <strong>{selectedBooking.phone}</strong>

                <span>Branch</span>
                <strong>{selectedBooking.outlet.name}</strong>

                <span>Quantity</span>
                <strong>{selectedBooking.quantity} thali(s)</strong>

                <span>Collection</span>
                <strong>
                  {formatDate(selectedBooking.collectionDate)}, {getSlotLabel(selectedBooking.slot)}
                </strong>

                <span>Status</span>
                <strong>{statusLabel[selectedBooking.status]}</strong>

                <span>Total</span>
                <strong>{formatMoney(selectedBooking.totalAmount)}</strong>

                <span>Advance</span>
                <strong>{formatMoney(selectedBooking.advanceAmount)}</strong>

                <span>Balance</span>
                <strong>{formatMoney(balanceOf(selectedBooking))}</strong>
              </div>

              {canPay && (
                <div className="pongal-payment-actions">
                  <button
                    disabled={busy || !!selectedBooking.advancePaidAt || selectedBooking.status !== "BOOKED"}
                    onClick={() => updatePayment(selectedBooking, "advance")}
                  >
                    {selectedBooking.advancePaidAt ? "Advance Received" : "Mark Advance Received"}
                  </button>

                  <button
                    disabled={
                      busy ||
                      !!selectedBooking.balancePaidAt ||
                      !["BOOKED", "COLLECTED"].includes(selectedBooking.status) ||
                      (!selectedBooking.advancePaidAt && Number(selectedBooking.advanceAmount) > 0)
                    }
                    onClick={() => updatePayment(selectedBooking, "balance")}
                  >
                    {selectedBooking.balancePaidAt ? "Balance Received" : "Mark Balance Received"}
                  </button>

                  <button
                    disabled={busy || selectedBooking.status !== "BOOKED"}
                    onClick={() => collectBooking(selectedBooking)}
                  >
                    Mark Collected
                  </button>
                </div>
              )}

              {canPay && selectedBooking.status === "BOOKED" && !selectedBooking.advancePaidAt && (
                <p className="pongal-small-note">
                  Mark the advance as received before marking the balance.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* KITCHEN REPORT */}

      {activeTab === "kitchen" && (
        <section className="pongal-panel">
          <div className="pongal-panel-heading">
            <div>
              <h2>Hourly Kitchen Preparation Report</h2>
              <p>
                {currentBranchName} · {date ? formatDate(date) : "—"} · Thalis grouped by
                collection time
              </p>
            </div>

            <span className="pongal-branch-tag">Kitchen</span>
          </div>

          <div className="pongal-kitchen-summary">
            <div>
              <span>Total booked thalis</span>
              <strong>{reportThalis}</strong>
            </div>

            <div>
              <span>Total bookings</span>
              <strong>{reportBookings}</strong>
            </div>

            <div>
              <span>Estimated sales (all dates)</span>
              <strong>{summary?.money ? formatMoney(summary.money.totalSales) : "—"}</strong>
            </div>
          </div>

          <div className="pongal-hourly-grid">
            {reportSlots.map((item) => (
              <div className="pongal-hour-card" key={item.id}>
                <span>{getSlotLabel(item.id)}</span>
                <strong>{item.thaliCount}</strong>
                <small>
                  {item.bookingCount} booking
                  {item.bookingCount === 1 ? "" : "s"}
                </small>
              </div>
            ))}
          </div>

          <div className="pongal-kitchen-total">
            <span>Total thalis to prepare</span>
            <strong>{reportThalis}</strong>
          </div>
        </section>
      )}

      {/* PRINT RECEIPT */}

      {selectedBooking && (
        <div className="pongal-print-area">
          <div className="pongal-print-slip">
            <h2>SHREE ANNAPOORNA FOODS</h2>
            <h3>PONGAL SPECIAL THALI</h3>
            <p>Collection date: {formatDate(selectedBooking.collectionDate)}</p>
            <hr />

            <p><strong>Token:</strong> {selectedBooking.token}</p>
            <p><strong>Customer:</strong> {selectedBooking.customerName}</p>
            <p><strong>Phone:</strong> {selectedBooking.phone}</p>
            <p><strong>Branch:</strong> {selectedBooking.outlet.name}</p>
            <p><strong>Quantity:</strong> {selectedBooking.quantity}</p>
            <p><strong>Collection:</strong> {getSlotLabel(selectedBooking.slot)}</p>
            {selectedBooking.status !== "BOOKED" && (
              <p><strong>Status:</strong> {statusLabel[selectedBooking.status]}</p>
            )}
            <hr />

            <p><strong>Total:</strong> {formatMoney(selectedBooking.totalAmount)}</p>
            <p>
              <strong>Advance:</strong> {formatMoney(selectedBooking.advanceAmount)} (
              {selectedBooking.advancePaidAt ? "Paid" : "Pending"})
            </p>
            <p>
              <strong>Balance:</strong> {formatMoney(balanceOf(selectedBooking))} (
              {selectedBooking.balancePaidAt ? "Paid" : "Pending"})
            </p>
            <hr />

            <p className="pongal-print-thanks">Thank you. Happy Pongal!</p>
          </div>
        </div>
      )}
    </div>
  );
}
