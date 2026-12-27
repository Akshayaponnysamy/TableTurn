
import { useEffect, useMemo, useState } from "react";
import "./pongal.css";

type CollectionSlot = {
  id: string;
  label: string;
};

type Branch = {
  id: string;
  name: string;
};

type PongalBooking = {
  id: string;
  token: string;
  customerName: string;
  phone: string;
  branchId: string;
  branchName: string;
  quantity: number;
  collectionSlot: string;
  thaliPrice: number;
  totalAmount: number;
  advanceAmount: number;
  balanceAmount: number;
  advancePaid: boolean;
  balancePaid: boolean;
  createdAt: string;
};

const BRANCHES: Branch[] = [
  { id: "tnagar", name: "T. Nagar" },
  { id: "mylapore", name: "Mylapore" },
  { id: "adyar", name: "Adyar" },
  { id: "velachery", name: "Velachery" },
  { id: "annanagar", name: "Anna Nagar" },
  { id: "omr", name: "OMR" },
];

const ALL_BRANCHES = "all";

const BOOKING_OPEN_DATE = "2027-01-02";
const BOOKING_CLOSE_DATE = "2027-01-14";

const BOOKINGS_KEY = "tableturn_pongal_bookings";
const PRICE_KEY = "tableturn_pongal_thali_price";

const COLLECTION_SLOTS: CollectionSlot[] = [
  { id: "08:00", label: "8:00 AM – 9:00 AM" },
  { id: "09:00", label: "9:00 AM – 10:00 AM" },
  { id: "10:00", label: "10:00 AM – 11:00 AM" },
  { id: "11:00", label: "11:00 AM – 12:00 PM" },
  { id: "12:00", label: "12:00 PM – 1:00 PM" },
  { id: "13:00", label: "1:00 PM – 2:00 PM" },
  { id: "14:00", label: "2:00 PM – 3:00 PM" },
  { id: "15:00", label: "3:00 PM – 4:00 PM" },
  { id: "16:00", label: "4:00 PM – 5:00 PM" },
  { id: "17:00", label: "5:00 PM – 6:00 PM" },
  { id: "18:00", label: "6:00 PM – 7:00 PM" },
  { id: "19:00", label: "7:00 PM – 8:00 PM" },
  { id: "20:00", label: "8:00 PM – 9:00 PM" },
];

function readBookings(): PongalBooking[] {
  try {
    const saved = localStorage.getItem(BOOKINGS_KEY);
    if (!saved) return [];

    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];

    return parsed.map((booking: PongalBooking) => {
      const branch = BRANCHES.find(
        (item) => item.id === booking.branchId,
      );

      return {
        ...booking,
        branchId: branch?.id ?? "tnagar",
        branchName: branch?.name ?? "T. Nagar",
      };
    });
  } catch {
    return [];
  }
}

function readPrice(): number {
  try {
    const saved = localStorage.getItem(PRICE_KEY);
    return saved === null ? 0 : Number(saved);
  } catch {
    return 0;
  }
}

function formatMoney(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getSlotLabel(slotId: string): string {
  return (
    COLLECTION_SLOTS.find((slot) => slot.id === slotId)?.label ?? slotId
  );
}

function createToken(): string {
  return `PGL${Date.now().toString().slice(-7)}`;
}

export default function Pongal() {
  const [bookings, setBookings] = useState<PongalBooking[]>(readBookings);
  const [thaliPrice, setThaliPrice] = useState<number>(readPrice());

  const [selectedBranch, setSelectedBranch] = useState<string>(ALL_BRANCHES);

  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [collectionSlot, setCollectionSlot] = useState("08:00");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");

  const [activeTab, setActiveTab] = useState<
    "booking" | "bookings" | "kitchen"
  >("booking");

  const [selectedBooking, setSelectedBooking] =
    useState<PongalBooking | null>(null);

  useEffect(() => {
    localStorage.setItem(BOOKINGS_KEY, JSON.stringify(bookings));
  }, [bookings]);

  useEffect(() => {
    localStorage.setItem(PRICE_KEY, String(thaliPrice));
  }, [thaliPrice]);

  const today = new Date();

  const todayString = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0"),
  ].join("-");

  const bookingWindowOpen =
    todayString >= BOOKING_OPEN_DATE &&
    todayString <= BOOKING_CLOSE_DATE;

  const totalAmount = thaliPrice * quantity;
  const advanceAmount = Math.round((totalAmount / 2) * 100) / 100;
  const balanceAmount = totalAmount - advanceAmount;

  // Branch-wise bookings or combined bookings.
  const branchBookings = useMemo(() => {
    if (selectedBranch === ALL_BRANCHES) return bookings;

    return bookings.filter(
      (booking) => booking.branchId === selectedBranch,
    );
  }, [bookings, selectedBranch]);

  const filteredBookings = useMemo(() => {
    const term = search.trim().toLowerCase();

    if (!term) return branchBookings;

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

  const totalSales = branchBookings.reduce(
    (sum, booking) => sum + booking.totalAmount,
    0,
  );

  const totalAdvanceReceived = branchBookings.reduce(
    (sum, booking) =>
      sum + (booking.advancePaid ? booking.advanceAmount : 0),
    0,
  );

  const pendingBalance = branchBookings.reduce(
    (sum, booking) =>
      sum + (booking.balancePaid ? 0 : booking.balanceAmount),
    0,
  );

  const hourlyReport = COLLECTION_SLOTS.map((slot) => {
    const slotBookings = branchBookings.filter(
      (booking) => booking.collectionSlot === slot.id,
    );

    return {
      ...slot,
      bookingCount: slotBookings.length,
      thaliCount: slotBookings.reduce(
        (sum, booking) => sum + booking.quantity,
        0,
      ),
    };
  });

  function createBooking(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");

    if (selectedBranch === ALL_BRANCHES) {
      setNotice("Please select an individual branch before creating a booking.");
      return;
    }

    if (!bookingWindowOpen) {
      setNotice(
        `Advance bookings open on ${formatDate(BOOKING_OPEN_DATE)} and close on ${formatDate(BOOKING_CLOSE_DATE)}.`,
      );
      return;
    }

    if (!customerName.trim()) {
      setNotice("Please enter the customer name.");
      return;
    }

    if (!/^[6-9]\d{9}$/.test(phone.trim())) {
      setNotice("Please enter a valid 10-digit Indian mobile number.");
      return;
    }

    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      setNotice("Please enter a quantity between 1 and 100.");
      return;
    }

    if (thaliPrice <= 0 || !Number.isFinite(thaliPrice)) {
      setNotice("Please set the approved Pongal thali price first.");
      return;
    }

    const branch = BRANCHES.find(
      (item) => item.id === selectedBranch,
    );

    if (!branch) return;

    const total = thaliPrice * quantity;
    const advance = Math.round((total / 2) * 100) / 100;

    const newBooking: PongalBooking = {
      id:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `booking-${Date.now()}`,
      token: createToken(),
      customerName: customerName.trim(),
      phone: phone.trim(),
      branchId: branch.id,
      branchName: branch.name,
      quantity,
      collectionSlot,
      thaliPrice,
      totalAmount: total,
      advanceAmount: advance,
      balanceAmount: total - advance,
      advancePaid: false,
      balancePaid: false,
      createdAt: new Date().toISOString(),
    };

    setBookings((previous) => [newBooking, ...previous]);
    setSelectedBooking(newBooking);
    setCustomerName("");
    setPhone("");
    setQuantity(1);
    setCollectionSlot("08:00");
    setNotice(`Booking created successfully for ${branch.name}.`);
    setActiveTab("bookings");
  }

  function updatePayment(
    bookingId: string,
    paymentType: "advance" | "balance",
  ) {
    const booking = bookings.find((item) => item.id === bookingId);

    if (!booking) return;

    if (paymentType === "balance" && !booking.advancePaid) {
      setNotice("Collect the advance payment before marking the balance.");
      return;
    }

    setBookings((previous) =>
      previous.map((item) => {
        if (item.id !== bookingId) return item;

        return paymentType === "advance"
          ? { ...item, advancePaid: true }
          : { ...item, balancePaid: true };
      }),
    );

    setSelectedBooking((previous) => {
      if (!previous || previous.id !== bookingId) return previous;

      return paymentType === "advance"
        ? { ...previous, advancePaid: true }
        : { ...previous, balancePaid: true };
    });

    setNotice(
      paymentType === "advance"
        ? "Advance payment marked as received."
        : "Balance payment marked as received.",
    );
  }

  function deleteBooking(bookingId: string) {
    const confirmed = window.confirm(
      "Are you sure you want to delete this Pongal booking?",
    );

    if (!confirmed) return;

    setBookings((previous) =>
      previous.filter((booking) => booking.id !== bookingId),
    );

    if (selectedBooking?.id === bookingId) {
      setSelectedBooking(null);
    }

    setNotice("Booking deleted.");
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
      getSlotLabel(booking.collectionSlot),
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
      ? "All Six Branches"
      : BRANCHES.find((branch) => branch.id === selectedBranch)?.name ??
        "T. Nagar";

  return (
    <div className="pongal-page">
      <div className="pongal-hero">
        <div>
          <span className="pongal-eyebrow">SHREE ANNAPOORNA FOODS</span>
          <h1>Pongal Special Thali</h1>
          <p>Special Pongal collection bookings · Six Branches</p>

          <div className="pongal-event-details">
            <span>Event: 14 January 2027</span>
            <span>Advance booking: 2 January 2027 onwards</span>
          </div>
        </div>

        <div className="pongal-hero-icon" aria-hidden="true">
          🌾
        </div>
      </div>

      {/* BRANCH SELECTOR */}

      <section className="pongal-panel" style={{ marginBottom: 20 }}>
        <div className="pongal-panel-heading">
          <div>
            <h2>Branch Selection</h2>
            <p>Select a branch to manage its Pongal bookings.</p>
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
          <option value="all">All Six Branches – Combined View</option>
          {BRANCHES.map((branch) => (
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
          New Booking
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
      </div>

      {notice && (
        <div className="pongal-notice" role="status">
          {notice}
        </div>
      )}

      {/* NEW BOOKING */}

      {activeTab === "booking" && (
        <div className="pongal-content-grid">
          <section className="pongal-panel">
            <div className="pongal-panel-heading">
              <div>
                <h2>Create Pongal Booking</h2>
                <p>Enter customer and collection details.</p>
              </div>

              <span className="pongal-branch-tag">
                {currentBranchName}
              </span>
            </div>

            {selectedBranch === ALL_BRANCHES && (
              <div className="pongal-booking-closed">
                <strong>Select an individual branch.</strong>
                <p>
                  All Branches is a combined reporting view. Select a
                  specific branch before creating a booking.
                </p>
              </div>
            )}

            {!bookingWindowOpen && (
              <div className="pongal-booking-closed">
                <strong>Advance booking is not open yet.</strong>
                <p>
                  Booking opens on {formatDate(BOOKING_OPEN_DATE)} and
                  closes on {formatDate(BOOKING_CLOSE_DATE)}.
                </p>
              </div>
            )}

            <form onSubmit={createBooking} className="pongal-form">
              <label>
                Customer name
                <input
                  value={customerName}
                  onChange={(event) => setCustomerName(event.target.value)}
                  placeholder="Enter customer name"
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
                    setQuantity(Math.max(1, Number(event.target.value)))
                  }
                  required
                />
              </label>

              <label>
                Collection time
                <select
                  value={collectionSlot}
                  onChange={(event) => setCollectionSlot(event.target.value)}
                >
                  {COLLECTION_SLOTS.map((slot) => (
                    <option key={slot.id} value={slot.id}>
                      {slot.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="pongal-price-box">
                <div>
                  <span>Thali price</span>
                  <strong>{formatMoney(thaliPrice)}</strong>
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
                  <span>50% advance</span>
                  <strong>{formatMoney(advanceAmount)}</strong>
                </div>

                <div>
                  <span>Balance at collection</span>
                  <strong>{formatMoney(balanceAmount)}</strong>
                </div>
              </div>

              <button
                className="pongal-primary-button"
                type="submit"
                disabled={
                  !bookingWindowOpen ||
                  thaliPrice <= 0 ||
                  selectedBranch === ALL_BRANCHES
                }
              >
                Create Booking
              </button>
            </form>
          </section>

          <aside className="pongal-panel pongal-price-settings">
            <h2>Thali Price Setup</h2>

            <p>
              Enter the approved price. This price is currently shared
              across all six branches.
            </p>

            <label>
              Approved price per thali (₹)
              <input
                type="number"
                min="0"
                step="0.01"
                value={thaliPrice || ""}
                placeholder="Enter approved price"
                onChange={(event) =>
                  setThaliPrice(
                    event.target.value === ""
                      ? 0
                      : Math.max(0, Number(event.target.value)),
                  )
                }
              />
            </label>

            <div className="pongal-info-note">
              <strong>Payment process</strong>
              <p>
                The system calculates 50% advance and 50% balance.
                Staff must manually mark payments as received.
              </p>
            </div>

            <div className="pongal-info-note">
              <strong>Kitchen preparation</strong>
              <p>
                Bookings are grouped by collection hour for the selected
                branch.
              </p>
            </div>

            <div className="pongal-info-note">
              <strong>Six-branch management</strong>
              <p>
                Each booking is saved with its selected branch. Use All
                Six Branches to view combined booking reports.
              </p>
            </div>
          </aside>
        </div>
      )}

      {/* BOOKING LIST */}

      {activeTab === "bookings" && (
        <section className="pongal-panel">
          <div className="pongal-panel-heading pongal-list-heading">
            <div>
              <h2>Pongal Booking List</h2>
              <p>
                {currentBranchName} · {filteredBookings.length} bookings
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
                  {selectedBranch === ALL_BRANCHES && <th>Branch</th>}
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
                    <td>{getSlotLabel(booking.collectionSlot)}</td>
                    <td>{formatMoney(booking.totalAmount)}</td>

                    <td>
                      <span
                        className={
                          booking.advancePaid
                            ? "pongal-payment-paid"
                            : "pongal-payment-pending"
                        }
                      >
                        {booking.advancePaid ? "Paid" : "Pending"}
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
                        {booking.balancePaid ? "Paid" : "Pending"}
                      </span>
                    </td>

                    <td>
                      <div className="pongal-actions">
                        <button onClick={() => setSelectedBooking(booking)}>
                          View
                        </button>

                        <button onClick={() => printBooking(booking)}>
                          Print
                        </button>

                        <button
                          className="pongal-delete-button"
                          onClick={() => deleteBooking(booking.id)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}

                {filteredBookings.length === 0 && (
                  <tr>
                    <td
                      colSpan={selectedBranch === ALL_BRANCHES ? 10 : 9}
                      className="pongal-empty"
                    >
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
                <strong>{selectedBooking.quantity} thali(s)</strong>

                <span>Collection slot</span>
                <strong>{getSlotLabel(selectedBooking.collectionSlot)}</strong>

                <span>Total</span>
                <strong>{formatMoney(selectedBooking.totalAmount)}</strong>

                <span>Advance</span>
                <strong>{formatMoney(selectedBooking.advanceAmount)}</strong>

                <span>Balance</span>
                <strong>{formatMoney(selectedBooking.balanceAmount)}</strong>
              </div>

              <div className="pongal-payment-actions">
                <button
                  disabled={selectedBooking.advancePaid}
                  onClick={() =>
                    updatePayment(selectedBooking.id, "advance")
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
                    updatePayment(selectedBooking.id, "balance")
                  }
                >
                  {selectedBooking.balancePaid
                    ? "Balance Received"
                    : "Mark Balance Received"}
                </button>
              </div>

              {!selectedBooking.advancePaid && (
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
                {currentBranchName} · 14 January 2027 · Thalis grouped by
                collection time
              </p>
            </div>

            <span className="pongal-branch-tag">Kitchen</span>
          </div>

          <div className="pongal-kitchen-summary">
            <div>
              <span>Total booked thalis</span>
              <strong>{totalThalis}</strong>
            </div>

            <div>
              <span>Total bookings</span>
              <strong>{branchBookings.length}</strong>
            </div>

            <div>
              <span>Estimated sales</span>
              <strong>{formatMoney(totalSales)}</strong>
            </div>
          </div>

          <div className="pongal-hourly-grid">
            {hourlyReport.map((slot) => (
              <div className="pongal-hour-card" key={slot.id}>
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
            <strong>{totalThalis}</strong>
          </div>
        </section>
      )}

      <div className="pongal-footer-note">
        <strong>Demo data note:</strong> Bookings, price and payment updates
        are stored in this browser only. Connect the backend and database
        before using this for live customer bookings.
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
              <strong>Token:</strong> {selectedBooking.token}
            </p>

            <p>
              <strong>Customer:</strong> {selectedBooking.customerName}
            </p>

            <p>
              <strong>Phone:</strong> {selectedBooking.phone}
            </p>

            <p>
              <strong>Branch:</strong> {selectedBooking.branchName}
            </p>

            <p>
              <strong>Quantity:</strong> {selectedBooking.quantity}
            </p>

            <p>
              <strong>Collection:</strong>{" "}
              {getSlotLabel(selectedBooking.collectionSlot)}
            </p>

            <hr />

            <p>
              <strong>Total:</strong>{" "}
              {formatMoney(selectedBooking.totalAmount)}
            </p>

            <p>
              <strong>Advance:</strong>{" "}
              {formatMoney(selectedBooking.advanceAmount)} (
              {selectedBooking.advancePaid ? "Paid" : "Pending"})
            </p>

            <p>
              <strong>Balance:</strong>{" "}
              {formatMoney(selectedBooking.balanceAmount)} (
              {selectedBooking.balancePaid ? "Paid" : "Pending"})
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
