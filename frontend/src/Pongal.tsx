
import { useEffect, useMemo, useState } from "react";
import "./pongal.css";
import PongalConfiguration from "./PongalConfiguration";
import { openCheckout } from "./services/razorpay";
import {
  cancelPongalBooking,
  getPaymentConfig,
  startCounterBookingPayment,
  verifyPayment,
} from "./services/api";
import {
  getPongalAdminOverview,
  getPongalAdminBookings,
  getPongalAdminKitchenReport,
  markPongalAdvancePaid,
  markPongalBalancePaid,
  updatePongalKitchenStatus,
  type PongalAdminOverview,
  type PongalAdminBooking,
  type PongalAdminKitchenReportRow,
  type PongalKitchenStatus,
} from "./services/api";

type PongalBooking = {
  id: string;
  token: string;
  customerName: string;
  phone: string;
  branchId: string;
  branchName: string;
  quantity: number;
  collectionSlot: string;
  slotLabel: string;
  bookingStatus: string;
  kitchenStatus: string;
  totalAmount: number;
  advanceAmount: number;
  balanceAmount: number;
  advancePaid: boolean;
  refundDue: boolean;
  balancePaid: boolean;
  createdAt: string;
};

const ALL_BRANCHES = "all";

function formatMoney(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatDate(date: string): string {
  const datePart = date?.slice(0, 10);
  const parsedDate = new Date(`${datePart}T00:00:00`);

  if (!datePart || Number.isNaN(parsedDate.getTime())) {
    return "Date unavailable";
  }

  return parsedDate.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export default function Pongal({
  token,
  role,
}: {
  token: string;
  role: string;
}) {
  const canConfigurePongal = ["OWNER", "ADMIN", "MANAGER"].includes(role);

  const canUpdatePongalPayments = [
    "OWNER",
    "ADMIN",
    "MANAGER",
    "CASHIER",
  ].includes(role);

  const canUpdatePongalKitchen = [
    "OWNER",
    "ADMIN",
    "MANAGER",
    "KITCHEN",
  ].includes(role);

  const [bookings, setBookings] = useState<PongalBooking[]>([]);
  const [overview, setOverview] = useState<PongalAdminOverview | null>(null);
  const [selectedEventId, setSelectedEventId] = useState("");
  const [kitchenRows, setKitchenRows] = useState<
    PongalAdminKitchenReportRow[]
  >([]);
  const [, setLoading] = useState(true);
  const [, setRefreshing] = useState(false);
  const [selectedBranch, setSelectedBranch] =
    useState<string>(ALL_BRANCHES);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");

  const [activeTab, setActiveTab] = useState<
    "booking" | "bookings" | "kitchen" | "configuration"
  >("booking");

  const [selectedBooking, setSelectedBooking] =
    useState<PongalBooking | null>(null);

  function mapBooking(booking: PongalAdminBooking): PongalBooking {
    const bookingQuantity = booking.items.reduce(
      (sum, item) => sum + item.quantity,
      0,
    );

    return {
      id: booking.id,
      token: booking.reference,
      customerName: booking.customerName,
      phone: booking.customerPhone,
      branchId: booking.outletId,
      branchName: booking.outlet.name,
      quantity: bookingQuantity,
      collectionSlot: booking.slot.startsAt,
      slotLabel: `${new Date(booking.slot.startsAt).toLocaleTimeString(
        "en-IN",
        {
          timeZone: "Asia/Kolkata",
          hour: "numeric",
          minute: "2-digit",
        },
      )} – ${new Date(booking.slot.endsAt).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "numeric",
        minute: "2-digit",
      })}`,
      bookingStatus: booking.status,
      kitchenStatus: booking.kitchenStatus,
      totalAmount: Number(booking.totalAmount),
      advanceAmount: Number(booking.advanceAmount),
      balanceAmount: Number(booking.balanceAmount),
      advancePaid: booking.advancePaymentStatus === "PAID",
      balancePaid: booking.balancePaymentStatus === "PAID",
      refundDue:
        Boolean(booking.payments?.some((payment) => payment.needsRefund)) ||
        ((booking.status === "CANCELLED" || booking.status === "EXPIRED") &&
          booking.advancePaymentStatus === "PAID"),
      createdAt: booking.createdAt,
    };
  }

  async function loadAdminData(
    showLoading = false,
    eventId = selectedEventId,
  ) {
    if (showLoading) {
      setRefreshing(true);
    }

    try {
      const nextOverview = await getPongalAdminOverview(
        token,
        eventId || undefined,
      );

      const resolvedEventId =
        eventId &&
        nextOverview.events?.some((event) => event.id === eventId)
          ? eventId
          : nextOverview.event.id;

      const [nextBookings, nextKitchenRows] = await Promise.all([
        getPongalAdminBookings(token, undefined, resolvedEventId),
        getPongalAdminKitchenReport(token, undefined, resolvedEventId),
      ]);

      const mappedBookings = nextBookings.map(mapBooking);

      setOverview(nextOverview);
      setSelectedEventId(resolvedEventId);
      setBookings(mappedBookings);
      setKitchenRows(nextKitchenRows);
      setNotice("");

      return mappedBookings;
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Unable to load Pongal admin data.",
      );

      return null;
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    void loadAdminData();
  }, [token]);

  const branchBookings = useMemo(() => {
    if (selectedBranch === ALL_BRANCHES) {
      return bookings;
    }

    return bookings.filter(
      (booking) => booking.branchId === selectedBranch,
    );
  }, [bookings, selectedBranch]);

  const filteredBookings = useMemo(() => {
    const term = search.trim().toLowerCase();

    if (!term) {
      return branchBookings;
    }

    return branchBookings.filter(
      (booking) =>
        booking.customerName.toLowerCase().includes(term) ||
        booking.phone.includes(term) ||
        booking.token.toLowerCase().includes(term),
    );
  }, [branchBookings, search]);

  const totalThalis = branchBookings.reduce(
    (sum, booking) => sum + booking.quantity,
    0,
  );

  const totalAdvanceReceived = branchBookings.reduce(
    (sum, booking) =>
      sum + (booking.advancePaid ? booking.advanceAmount : 0),
    0,
  );

  const pendingBalance = branchBookings.reduce(
    (sum, booking) =>
      sum +
      (booking.advancePaid ? 0 : booking.advanceAmount) +
      (booking.balancePaid ? 0 : booking.balanceAmount),
    0,
  );

  const hourlyReport = kitchenRows
    .filter(
      (row) =>
        selectedBranch === ALL_BRANCHES ||
        row.outletId === selectedBranch,
    )
    .map((row) => ({
      id: `${row.outletId}-${row.slotId}`,
      outletName: row.outletName,
      label: `${new Date(row.startsAt).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "numeric",
        minute: "2-digit",
      })} – ${new Date(row.endsAt).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "numeric",
        minute: "2-digit",
      })}`,
      bookingCount: row.bookingCount,
      thaliCount: row.thaliQuantity,
    }));

  const kitchenTotalThalis = hourlyReport.reduce(
    (sum, row) => sum + row.thaliCount,
    0,
  );

  const kitchenTotalBookings = hourlyReport.reduce(
    (sum, row) => sum + row.bookingCount,
    0,
  );

  const [onlinePayments, setOnlinePayments] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);

  useEffect(() => {
    let active = true;
    getPaymentConfig(token)
      .then((config) => active && setOnlinePayments(config.enabled))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token]);

  /** Reloads the list and keeps the open booking in step with it. */
  async function refreshSelected(bookingId: string) {
    const refreshed = await loadAdminData(true);
    if (refreshed) {
      setSelectedBooking((current) =>
        current?.id === bookingId
          ? refreshed.find((booking) => booking.id === bookingId) ?? current
          : current,
      );
    }
  }

  async function collectOnline(booking: PongalBooking, purpose: "advance" | "balance") {
    setNotice("");
    setPaymentBusy(true);
    let outcome: string;
    try {
      const start = await startCounterBookingPayment(token, booking.id, purpose);
      const proof = await openCheckout(start, {
        description: `Pongal booking ${booking.token}`,
        name: booking.customerName,
        phone: booking.phone,
      });
      const result = await verifyPayment(token, proof);
      outcome = result.needsRefund
        ? "Money was received but the booking could not take it. Refund as per policy."
        : "Online payment received and verified.";
    } catch (error) {
      outcome = error instanceof Error ? error.message : "Payment did not complete.";
    }
    // Reloading the list clears the notice, so the message is set after it.
    await refreshSelected(booking.id);
    setNotice(outcome);
    setPaymentBusy(false);
  }

  async function cancelBooking(booking: PongalBooking) {
    if (!window.confirm(`Cancel booking ${booking.token}? Refunds, if any, are handled by hand.`)) return;
    setNotice("");
    setPaymentBusy(true);
    let outcome = "Booking cancelled and its places released.";
    try {
      await cancelPongalBooking(token, booking.id);
    } catch (error) {
      outcome = error instanceof Error ? error.message : "Unable to cancel the booking.";
    }
    await refreshSelected(booking.id);
    setNotice(outcome);
    setPaymentBusy(false);
  }

  async function updatePayment(
    bookingId: string,
    paymentType: "advance" | "balance",
  ) {
    setNotice("");

    if (!canUpdatePongalPayments) {
      setNotice("You do not have permission to update payments.");
      return;
    }

    try {
      if (paymentType === "advance") {
        await markPongalAdvancePaid(token, bookingId);
      } else {
        await markPongalBalancePaid(token, bookingId);
      }

      const refreshedBookings = await loadAdminData(true);

      if (!refreshedBookings) {
        setNotice(
          "Payment was updated, but the booking list could not be refreshed. Please refresh the page.",
        );
        return;
      }

      const message =
        paymentType === "advance"
          ? "Advance payment updated successfully."
          : "Balance payment updated successfully.";

      setNotice(message);

      setSelectedBooking((current) =>
        current?.id === bookingId
          ? refreshedBookings.find(
              (booking) => booking.id === bookingId,
            ) ?? current
          : current,
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Unable to update payment.",
      );
    }
  }

  async function updateKitchenStatus(
    bookingId: string,
    status: PongalKitchenStatus,
  ) {
    setNotice("");

    if (!canUpdatePongalKitchen) {
      setNotice(
        "You do not have permission to update kitchen status.",
      );
      return;
    }

    try {
      await updatePongalKitchenStatus(token, bookingId, status);

      const refreshedBookings = await loadAdminData(true);

      if (!refreshedBookings) {
        setNotice(
          "Kitchen status was updated, but the booking list could not be refreshed. Please refresh the page.",
        );
        return;
      }

      setNotice("Kitchen status updated successfully.");

      setSelectedBooking((current) =>
        current?.id === bookingId
          ? refreshedBookings.find(
              (booking) => booking.id === bookingId,
            ) ?? current
          : current,
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Unable to update kitchen status.",
      );
    }
  }

  function printBooking(booking: PongalBooking) {
    setSelectedBooking(booking);

    window.setTimeout(() => {
      window.print();
    }, 150);
  }

  function exportBookings() {
    const header = [
      "Token",
      "Customer",
      "Phone",
      "Branch",
      "Quantity",
      "Collection Slot",
      "Total",
      "Advance",
      "Advance Paid",
      "Balance",
      "Balance Paid",
    ];

    const rows = filteredBookings.map((booking) => [
      booking.token,
      booking.customerName,
      booking.phone,
      booking.branchName,
      booking.quantity,
      booking.slotLabel,
      booking.totalAmount,
      booking.advanceAmount,
      booking.advancePaid ? "Yes" : "No",
      booking.balanceAmount,
      booking.balancePaid ? "Yes" : "No",
    ]);

    const csv = [header, ...rows]
      .map((row) =>
        row
          .map((value) => `"${String(value).replace(/"/g, '""')}"`)
          .join(","),
      )
      .join("\n");

    const blob = new Blob([csv], {
      type: "text/csv;charset=utf-8;",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `pongal-bookings-${selectedBranch}.csv`;
    link.click();

    URL.revokeObjectURL(url);
  }

  const currentBranchName =
    selectedBranch === ALL_BRANCHES
      ? "All Outlets"
      : overview?.outlets.find(
          (branch) => branch.id === selectedBranch,
        )?.name ?? "Selected Outlet";

  return (
    <div className="pongal-page">
      <div className="pongal-hero">
        <div>
          <span className="pongal-eyebrow">
            SHREE ANNAPOORNA FOODS
          </span>

          <h1>Pongal Special Thali</h1>

          <p>
            Special Pongal collection bookings · Six Branches
          </p>

          <div className="pongal-event-details">
            <span>Event: 14 January 2027</span>
            <span>Advance booking: 2 January 2027 onwards</span>
          </div>
        </div>

        <div className="pongal-hero-icon" aria-hidden="true">
          {"\u{1F4BE}"}
        </div>
      </div>

      {/* BRANCH SELECTOR */}

      <section
        className="pongal-panel"
        style={{ marginBottom: 20 }}
      >
        <div className="pongal-panel-heading">
          <div>
            <h2>Branch Selection</h2>
            <p>
              Select a branch to manage its Pongal bookings.
            </p>
          </div>

          <span className="pongal-branch-tag">
            {currentBranchName}
          </span>
        </div>

        <select
          className="pongal-branch-select"
          value={selectedBranch}
          onChange={(event) => {
            setSelectedBranch(event.target.value);
            setSelectedBooking(null);
            setSearch("");
            setNotice("");
          }}
        >
          <option value="all">
            All Outlets – Combined View
          </option>

          {(overview?.outlets ?? []).map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name}
            </option>
          ))}
        </select>
      </section>

      {/* STATISTICS */}

      <div className="pongal-stats">
        <div className="pongal-stat">
          <span>Total bookings</span>
          <strong>{branchBookings.length}</strong>
        </div>

        <div className="pongal-stat">
          <span>Total thalis</span>
          <strong>{totalThalis}</strong>
        </div>

        <div className="pongal-stat">
          <span>Advance received</span>
          <strong>{formatMoney(totalAdvanceReceived)}</strong>
        </div>

        <div className="pongal-stat">
          <span>Pending balance</span>
          <strong>{formatMoney(pendingBalance)}</strong>
        </div>
      </div>

      {/* TABS */}

      <div className="pongal-tabs">
        <button
          className={activeTab === "booking" ? "active" : ""}
          onClick={() => setActiveTab("booking")}
        >
          Event Overview
        </button>

        <button
          className={activeTab === "bookings" ? "active" : ""}
          onClick={() => setActiveTab("bookings")}
        >
          Booking List
        </button>

        <button
          className={activeTab === "kitchen" ? "active" : ""}
          onClick={() => setActiveTab("kitchen")}
        >
          Kitchen Report
        </button>

        {canConfigurePongal && (
          <button
            className={
              activeTab === "configuration" ? "active" : ""
            }
            onClick={() => setActiveTab("configuration")}
          >
            Configuration
          </button>
        )}
      </div>

      {notice && (
        <div className="pongal-notice" role="status">
          {notice}
        </div>
      )}

      {/* EVENT OVERVIEW */}

      {activeTab === "booking" && (
        <div className="pongal-content-grid">
          <section className="pongal-panel">
            <div className="pongal-panel-heading">
              <div>
                <h2>Event Overview</h2>
                <p>
                  Live event configuration from the backend.
                </p>
              </div>

              <span className="pongal-branch-tag">
                {currentBranchName}
              </span>
            </div>

            {overview && (
              <>
                <div className="pongal-info-note">
                  <label htmlFor="pongal-event-select">
                    Select event
                  </label>

                  <select
                    id="pongal-event-select"
                    value={selectedEventId}
                    onChange={(event) => {
                      setSelectedEventId(event.target.value);
                      void loadAdminData(
                        true,
                        event.target.value,
                      );
                    }}
                  >
                    {(overview.events ?? [overview.event]).map(
                      (event) => (
                        <option
                          key={event.id}
                          value={event.id}
                        >
                          {event.name}{" "}
                          {event.isActive
                            ? "(Active)"
                            : "(Inactive)"}
                        </option>
                      ),
                    )}
                  </select>

                  <strong>{overview.event.name}</strong>

                  <p>
                    Event date:{" "}
                    {formatDate(overview.event.eventDate)}
                  </p>

                  <p>
                    Booking window:{" "}
                    {formatDate(
                      overview.event.bookingOpenDate,
                    )}
                    {" – "}
                    {formatDate(
                      overview.event.bookingCloseDate,
                    )}
                  </p>

                  <p>
                    Event status:{" "}
                    {overview.event.isActive
                      ? "Active"
                      : "Inactive"}
                  </p>
                </div>

                {(overview.outlets ?? [])
                  .filter((outlet) =>
                    selectedBranch === ALL_BRANCHES
                      ? true
                      : outlet.id === selectedBranch,
                  )
                  .map((outlet) => (
                    <div
                      className="pongal-info-note"
                      key={outlet.id}
                    >
                      <strong>
                        {outlet.name} ({outlet.code})
                      </strong>

                      <p>Menu pricing and availability</p>

                      {(outlet.pongalOutletItems ?? []).map(
                        (item) => (
                          <p key={item.menuItem.id}>
                            {item.menuItem.name}:{" "}
                            {item.price == null
                              ? "Price not configured"
                              : formatMoney(
                                  Number(item.price),
                                )}
                            {" · "}
                            {item.isAvailable &&
                            item.menuItem.isActive
                              ? "Available"
                              : "Unavailable"}
                          </p>
                        ),
                      )}

                      <p>Collection slots</p>

                      {(outlet.pongalSlots ?? []).map(
                        (slot) => (
                          <p key={slot.id}>
                            {new Date(
                              slot.startsAt,
                            ).toLocaleTimeString("en-IN", {
                              timeZone: "Asia/Kolkata",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                            {" – "}
                            {new Date(
                              slot.endsAt,
                            ).toLocaleTimeString("en-IN", {
                              timeZone: "Asia/Kolkata",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                            {" · "}
                            {slot.reservedQuantity}/
                            {slot.capacity} reserved
                            {" · "}
                            {slot.isActive
                              ? "Active"
                              : "Inactive"}
                          </p>
                        ),
                      )}
                    </div>
                  ))}
              </>
            )}
          </section>

          <aside className="pongal-panel pongal-price-settings">
            <h2>Admin Operations</h2>

            <div className="pongal-info-note">
              <strong>Customer bookings</strong>
              <p>
                Customers create their bookings through the
                public Pongal ordering page. This admin screen
                displays bookings from the backend database.
              </p>
            </div>

            <div className="pongal-info-note">
              <strong>Payment management</strong>
              <p>
                Staff can record advance and balance payments
                after receiving them. Payment status is saved
                by the backend.
              </p>
            </div>

            <div className="pongal-info-note">
              <strong>Kitchen preparation</strong>
              <p>
                View collection quantities and update kitchen
                progress from the Kitchen Report.
              </p>
            </div>
          </aside>
        </div>
      )}

      {/* CONFIGURATION */}

      {canConfigurePongal &&
        activeTab === "configuration" &&
        overview && (
          <PongalConfiguration
            token={token}
            overview={overview}
            eventId={selectedEventId}
            onRefresh={(nextEventId) =>
              loadAdminData(
                true,
                nextEventId ?? selectedEventId,
              )
            }
          />
        )}

      {/* BOOKING LIST */}

      {activeTab === "bookings" && (
        <section className="pongal-panel">
          <div className="pongal-panel-heading pongal-list-heading">
            <div>
              <h2>Pongal Booking List</h2>
              <p>
                {currentBranchName} ·{" "}
                {filteredBookings.length} bookings
              </p>
            </div>

            <button
              className="pongal-secondary-button"
              onClick={exportBookings}
            >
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
                  {selectedBranch === ALL_BRANCHES && (
                    <th>Branch</th>
                  )}
                  <th>Quantity</th>
                  <th>Collection</th>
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

                    {selectedBranch === ALL_BRANCHES && (
                      <td>{booking.branchName}</td>
                    )}

                    <td>{booking.quantity}</td>
                    <td>{booking.slotLabel}</td>
                    <td>
                      {formatMoney(booking.totalAmount)}
                    </td>

                    <td>
                      <span
                        className={
                          booking.advancePaid
                            ? "pongal-payment-paid"
                            : "pongal-payment-pending"
                        }
                      >
                        {booking.advancePaid
                          ? "Paid"
                          : "Pending"}
                      </span>
                    </td>

                    <td>
                      <span
                        className={
                          booking.balancePaid
                            ? "pongal-payment-paid"
                            : "pongal-payment-pending"
                        }
                      >
                        {booking.balancePaid
                          ? "Paid"
                          : "Pending"}
                      </span>
                    </td>

                    <td>
                      <div className="pongal-actions">
                        <button
                          onClick={() =>
                            setSelectedBooking(booking)
                          }
                        >
                          View
                        </button>

                        <button
                          onClick={() =>
                            printBooking(booking)
                          }
                        >
                          Print
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}

                {filteredBookings.length === 0 && (
                  <tr>
                    <td
                      colSpan={
                        selectedBranch === ALL_BRANCHES
                          ? 10
                          : 9
                      }
                      className="pongal-empty"
                    >
                      No Pongal bookings found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* SELECTED BOOKING DETAILS */}

          {selectedBooking && (
            <div className="pongal-booking-detail">
              <div className="pongal-panel-heading">
                <div>
                  <h3>
                    Booking: {selectedBooking.token}
                  </h3>
                  <p>{selectedBooking.customerName}</p>
                </div>

                <button
                  className="pongal-close-button"
                  onClick={() => setSelectedBooking(null)}
                >
                  Close
                </button>
              </div>

              <div className="pongal-detail-grid">
                <span>Phone</span>
                <strong>{selectedBooking.phone}</strong>

                <span>Branch</span>
                <strong>{selectedBooking.branchName}</strong>

                <span>Quantity</span>
                <strong>
                  {selectedBooking.quantity} thali(s)
                </strong>

                <span>Collection slot</span>
                <strong>{selectedBooking.slotLabel}</strong>

                <span>Total</span>
                <strong>
                  {formatMoney(selectedBooking.totalAmount)}
                </strong>

                <span>Advance</span>
                <strong>
                  {formatMoney(selectedBooking.advanceAmount)}
                </strong>

                <span>Balance</span>
                <strong>
                  {formatMoney(selectedBooking.balanceAmount)}
                </strong>
              </div>

              {/* PAYMENT ACTIONS */}

              {canUpdatePongalPayments && (
                <div className="pongal-payment-actions">
                  <button
                    disabled={selectedBooking.advancePaid}
                    onClick={() =>
                      updatePayment(
                        selectedBooking.id,
                        "advance",
                      )
                    }
                  >
                    {selectedBooking.advancePaid
                      ? "Advance Received"
                      : "Mark Advance Received"}
                  </button>

                  <button
                    disabled={
                      !selectedBooking.advancePaid ||
                      selectedBooking.balancePaid
                    }
                    onClick={() =>
                      updatePayment(
                        selectedBooking.id,
                        "balance",
                      )
                    }
                  >
                    {selectedBooking.balancePaid
                      ? "Balance Received"
                      : "Mark Balance Received"}
                  </button>

                  {onlinePayments && !selectedBooking.advancePaid &&
                    selectedBooking.bookingStatus === "PENDING_PAYMENT" && (
                      <button disabled={paymentBusy} onClick={() => void collectOnline(selectedBooking, "advance")}>
                        Collect Advance Online
                      </button>
                    )}
                  {onlinePayments && selectedBooking.advancePaid && !selectedBooking.balancePaid &&
                    selectedBooking.bookingStatus === "CONFIRMED" && (
                      <button disabled={paymentBusy} onClick={() => void collectOnline(selectedBooking, "balance")}>
                        Collect Balance Online
                      </button>
                    )}
                </div>
              )}

              {selectedBooking.refundDue && (
                <p>
                  <strong>Money was received on this booking. Refund as per the client's policy; it is not automatic.</strong>
                </p>
              )}

              {["OWNER", "ADMIN", "MANAGER"].includes(role) &&
                !["CANCELLED", "COMPLETED"].includes(selectedBooking.bookingStatus) &&
                selectedBooking.kitchenStatus !== "COLLECTED" && (
                  <div className="pongal-payment-actions">
                    <button disabled={paymentBusy} onClick={() => void cancelBooking(selectedBooking)}>
                      Cancel Booking
                    </button>
                  </div>
                )}

              {/* KITCHEN ACTIONS */}

              <div className="pongal-payment-actions">
                <div>
                  <strong>Kitchen preparation</strong>

                  <p>
                    Booking:{" "}
                    {selectedBooking.bookingStatus.replaceAll(
                      "_",
                      " ",
                    )}
                  </p>

                  <p>
                    Kitchen:{" "}
                    {selectedBooking.kitchenStatus.replaceAll(
                      "_",
                      " ",
                    )}
                  </p>
                </div>

                {canUpdatePongalKitchen && (
                  <>
                    {selectedBooking.bookingStatus ===
                      "CONFIRMED" &&
                      selectedBooking.advancePaid &&
                      selectedBooking.kitchenStatus ===
                        "NOT_QUEUED" && (
                        <button
                          onClick={() =>
                            updateKitchenStatus(
                              selectedBooking.id,
                              "QUEUED",
                            )
                          }
                        >
                          Mark Queued
                        </button>
                      )}

                    {selectedBooking.bookingStatus ===
                      "CONFIRMED" &&
                      selectedBooking.advancePaid &&
                      selectedBooking.kitchenStatus ===
                        "QUEUED" && (
                        <button
                          onClick={() =>
                            updateKitchenStatus(
                              selectedBooking.id,
                              "PREPARING",
                            )
                          }
                        >
                          Start Preparing
                        </button>
                      )}

                    {selectedBooking.bookingStatus ===
                      "CONFIRMED" &&
                      selectedBooking.advancePaid &&
                      selectedBooking.kitchenStatus ===
                        "PREPARING" && (
                        <button
                          onClick={() =>
                            updateKitchenStatus(
                              selectedBooking.id,
                              "READY",
                            )
                          }
                        >
                          Mark Ready
                        </button>
                      )}

                    {selectedBooking.bookingStatus ===
                      "CONFIRMED" &&
                      selectedBooking.advancePaid &&
                      selectedBooking.kitchenStatus ===
                        "READY" && (
                        <button
                          onClick={() =>
                            updateKitchenStatus(
                              selectedBooking.id,
                              "COLLECTED",
                            )
                          }
                        >
                          Mark Collected
                        </button>
                      )}
                  </>
                )}
              </div>

              {!selectedBooking.advancePaid && (
                <p className="pongal-small-note">
                  Mark the advance as received before marking
                  the balance.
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
                {currentBranchName} · 14 January 2027 ·
                Thalis grouped by collection time
              </p>
            </div>

            <span className="pongal-branch-tag">
              Kitchen
            </span>
          </div>

          <div className="pongal-kitchen-summary">
            <div>
              <span>Total booked thalis</span>
              <strong>{kitchenTotalThalis}</strong>
            </div>

            <div>
              <span>Total bookings</span>
              <strong>{kitchenTotalBookings}</strong>
            </div>

            <div>
              <span>Estimated sales</span>
              <strong>
                {formatMoney(
                  branchBookings
                    .filter(
                      (booking) =>
                        booking.advancePaid &&
                        booking.bookingStatus !== "CANCELLED" &&
                        booking.bookingStatus !== "EXPIRED",
                    )
                    .reduce(
                      (sum, booking) =>
                        sum + booking.totalAmount,
                      0,
                    ),
                )}
              </strong>
            </div>
          </div>

          <div className="pongal-hourly-grid">
            {hourlyReport.map((slot) => (
              <div
                className="pongal-hour-card"
                key={slot.id}
              >
                {selectedBranch === ALL_BRANCHES && (
                  <small>{slot.outletName}</small>
                )}

                <span>{slot.label}</span>

                <strong>{slot.thaliCount}</strong>

                <small>
                  {slot.bookingCount} booking
                  {slot.bookingCount === 1 ? "" : "s"}
                </small>
              </div>
            ))}
          </div>

          <div className="pongal-kitchen-total">
            <span>Total thalis to prepare</span>
            <strong>{kitchenTotalThalis}</strong>
          </div>
        </section>
      )}

      <div className="pongal-footer-note">
        <strong>Backend data:</strong> Event settings,
        bookings, payment records and kitchen updates are
        loaded from the backend database.
      </div>

      {/* PRINT RECEIPT */}

      {selectedBooking && (
        <div className="pongal-print-area">
          <div className="pongal-print-slip">
            <h2>SHREE ANNAPOORNA FOODS</h2>
            <h3>PONGAL SPECIAL THALI</h3>
            <p>Event date: 14 January 2027</p>

            <hr />

            <p>
              <strong>Token:</strong>{" "}
              {selectedBooking.token}
            </p>

            <p>
              <strong>Customer:</strong>{" "}
              {selectedBooking.customerName}
            </p>

            <p>
              <strong>Phone:</strong>{" "}
              {selectedBooking.phone}
            </p>

            <p>
              <strong>Branch:</strong>{" "}
              {selectedBooking.branchName}
            </p>

            <p>
              <strong>Quantity:</strong>{" "}
              {selectedBooking.quantity}
            </p>

            <p>
              <strong>Collection:</strong>{" "}
              {selectedBooking.slotLabel}
            </p>

            <hr />

            <p>
              <strong>Total:</strong>{" "}
              {formatMoney(selectedBooking.totalAmount)}
            </p>

            <p>
              <strong>Advance:</strong>{" "}
              {formatMoney(selectedBooking.advanceAmount)} (
              {selectedBooking.advancePaid
                ? "Paid"
                : "Pending"}
              )
            </p>

            <p>
              <strong>Balance:</strong>{" "}
              {formatMoney(selectedBooking.balanceAmount)} (
              {selectedBooking.balancePaid
                ? "Paid"
                : "Pending"}
              )
            </p>

            <hr />

            <p className="pongal-print-thanks">
              Thank you. Happy Pongal!
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
