import { openCheckout } from "./services/razorpay";
import { useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import Pongal from "./Pongal";
import type { LoginResponse } from "./services/auth";
import {
  ApiError,
  checkBackendHealth,
  createOrder as createOrderRequest,
  getPaymentConfig,
  startOrderPayment,
  verifyPayment,
  getClientMenu,
  cancelOrder as cancelOrderRequest,
  setOrderStatus,
  type ClientMenuItem,
  type OrderStatus,
} from "./services/api";
import {
  businessDay,
  remaining,
  toMenuItem,
  toOrders,
  type MenuItem,
  type Order,
  type OrderSource,
  type OrderType,
} from "./mapping";
import { useRestaurantData } from "./useRestaurantData";
import MenuImport from "./MenuImport";
import ClientMenu from "./ClientMenu";

/* -------------------------------------------------------
   TYPES
------------------------------------------------------- */

type Page =
  | "Dashboard"
  | "New Order"
  | "Orders"
  | "Kitchen Display"
  | "Menu Management"
  | "Reports"
  | "Pongal Bookings";

type CartEntry = {
  clientMenuItemId: string;
  quantity: number;
};

type ClientCartLine = {
  clientMenuItemId: string;
  operationalMenuItemId: string;
  menuItemId: string;
  name: string;
  price: number;
  gst: number;
  quantity: number;
};

type OrderingMenuItem = MenuItem & {
  clientMenuItemId: string;
  operationalMenuItemId: string | null;
  isAvailable: boolean;
  inventoryAvailable: boolean;
};

type PrintType = "token" | "bill" | "kitchen" | "dayclose";

const ALL_BRANCHES = "all";

const SELECTED_BRANCH_KEY = "tableturn_selected_branch";

/* Mirrors the backend lifecycle; the server still enforces it. */
const NEXT_STATUS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "CANCELLED"],
  PREPARING: ["READY"],
  READY: ["SERVED"],
  SERVED: [],
  CANCELLED: [],
};

const OPEN_STATUSES: OrderStatus[] = [
  "PENDING",
  "ACCEPTED",
  "PREPARING",
  "READY",
];

/* Re-uses the existing status pill colours. */
const STATUS_CLASS: Record<string, string> = {
  PENDING: "received",
  ACCEPTED: "received",
  PREPARING: "preparing",
  READY: "ready",
  SERVED: "completed",
  CANCELLED: "cancelled",
};

const NO_IMAGE =
  "data:image/svg+xml;charset=UTF-8," +
  encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" width="500" height="350">
      <rect width="100%" height="100%" fill="#f1f3f5"/>
      <text x="50%" y="48%" text-anchor="middle"
        font-family="Arial" font-size="22" fill="#8993a1">
        Food image unavailable
      </text>
      <text x="50%" y="58%" text-anchor="middle"
        font-family="Arial" font-size="14" fill="#a1aab6">
        Add image to public/food-images
      </text>
    </svg>
  `);

/* -------------------------------------------------------
   HELPERS
------------------------------------------------------- */

function money(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value);
}

function isActive(item: MenuItem): boolean {
  return item.active === "Y";
}

function readSelectedBranch(): string {
  try {
    return localStorage.getItem(SELECTED_BRANCH_KEY) || "";
  } catch {
    return "";
  }
}

function dateLabel(date: string): string {
  return new Date(date).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/* -------------------------------------------------------
   MAIN APP
------------------------------------------------------- */

type AppProps = {
  session: LoginResponse["data"];
};

export default function App({ session }: AppProps) {
  const { token, staff } = session;
  const canCreateOrders = staff.role !== "KITCHEN";
  const canUpdateOrders = ["OWNER", "ADMIN", "MANAGER", "KITCHEN"].includes(staff.role);
  const canEditMenu = ["OWNER", "ADMIN", "MANAGER"].includes(staff.role);
  const canAccessPongal = [
    "OWNER",
    "ADMIN",
    "MANAGER",
    "KITCHEN",
    "CASHIER",
  ].includes(staff.role);

  const [page, setPage] = useState<Page>("Dashboard");

  const [chosenBranch, setSelectedBranch] =
    useState<string>(readSelectedBranch);
  const [chosenStation, setSelectedStation] = useState("");

  const [cartEntries, setCart] = useState<CartEntry[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  // Re-used until the order is confirmed, so a retry cannot create a duplicate.
  const requestRef = useRef({ signature: "", id: "" });
  // An emptied cart starts a new order, even if it later looks the same.
  useEffect(() => {
    if (cartEntries.length === 0) requestRef.current = { signature: "", id: "" };
  }, [cartEntries]);
  const [busyId, setBusyId] = useState("");
  const [onlinePayments, setOnlinePayments] = useState(false);

  useEffect(() => {
    let active = true;
    getPaymentConfig(token)
      .then((config) => active && setOnlinePayments(config.enabled))
      .catch(() => active && setOnlinePayments(false));
    return () => {
      active = false;
    };
  }, [token]);
  // The backend allows a saved branch only while this account can still use it.
  const [outletChoices, setOutletChoices] = useState<string[]>([]);
  const [clientMenu, setClientMenu] = useState<ClientMenuItem[]>([]);
  const [, setClientMenuLoading] = useState(false);
  const [, setClientMenuError] = useState("");

  const selectedBranch =
    chosenBranch === ALL_BRANCHES && outletChoices.length > 1
      ? ALL_BRANCHES
      : outletChoices.includes(chosenBranch)
        ? chosenBranch
        : outletChoices[0] ?? "";

  const data = useRestaurantData(token, staff, selectedBranch, chosenStation);

  const selectedOutlet = (data.outlets ?? []).find(
    (outlet) => outlet.id === selectedBranch
  );

  useEffect(() => {
    let cancelled = false;

    if (!selectedBranch || selectedBranch === ALL_BRANCHES) {
      setClientMenu([]);
      setClientMenuLoading(false);
      setClientMenuError("");
      return;
    }

    setClientMenuLoading(true);
    setClientMenuError("");

    getClientMenu(token, selectedBranch)
      .then((items) => {
        if (!cancelled) setClientMenu(items);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setClientMenu([]);
          setClientMenuError(
            error instanceof Error ? error.message : "Unable to load menu."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setClientMenuLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token, selectedBranch]);
  const selectedStation = data.stations.some((s) => s.id === chosenStation)
    ? chosenStation
    : "";

  const branches = useMemo(
    () =>
      (data.outlets ?? []).map((outlet) => ({
        id: outlet.id,
        name: outlet.name,
        location: outlet.code || "—"
      })),
    [data.outlets]
  );

  if (branches.map((b) => b.id).join() !== outletChoices.join()) {
    setOutletChoices(branches.map((b) => b.id));
  }

  function getBranchName(branchId: string): string {
    return branches.find((branch) => branch.id === branchId)?.name ?? "Outlet";
  }

  const orders: Order[] = useMemo(
    () =>
      branches
        .flatMap((branch) => {
          const outlet = data.byOutlet[branch.id];
          return outlet
            ? toOrders(outlet.orders, branch.name, outlet.historyCapped)
            : [];
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [branches, data.byOutlet]
  );

  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [customer, setCustomer] = useState("");
  const [phone, setPhone] = useState("");

  const [customerNameError, setCustomerNameError] = useState("");
  const [phoneError, setPhoneError] = useState("");

  const [payment, setPayment] = useState("Cash");

  const [orderSource, setOrderSource] =
    useState<OrderSource>("Counter");

  const [channel, setChannel] =
    useState<OrderType>("Dine In");

  const [backendStatus, setBackendStatus] = useState("Checking");
  const [notice, setNotice] = useState("");
  const [printOrderId, setPrintOrderId] = useState("");
  const printOrder = orders.find((order) => order.id === printOrderId) ?? null;
  const [printType, setPrintType] = useState<PrintType>("bill");
  const [showCheckout, setShowCheckout] = useState(false);


  useEffect(() => {
    if (!selectedBranch) return;
    try {
      localStorage.setItem(SELECTED_BRANCH_KEY, selectedBranch);
    } catch {
      // Remembering the branch is optional.
    }
  }, [selectedBranch]);

  /* -------------------------------------------------------
     BACKEND HEALTH CHECK
  ------------------------------------------------------- */

  useEffect(() => {
    let mounted = true;

    checkBackendHealth()
      .then(() => {
        if (mounted) setBackendStatus("Connected");
      })
      .catch(() => {
        if (mounted) setBackendStatus("Offline");
      });

    return () => {
      mounted = false;
    };
  }, []);

  /* -------------------------------------------------------
     BRANCH MENU
  ------------------------------------------------------- */

  const currentMenu: OrderingMenuItem[] = useMemo(() => {
    if (!selectedBranch || selectedBranch === ALL_BRANCHES) return [];

    const inventory = data.byOutlet[selectedBranch]?.inventory ?? [];

    return clientMenu.map((clientItem) => {
      const branchPrice = clientItem.outletPrices[0];
      const rawPrice = branchPrice?.price;

      const parsedPrice =
        rawPrice === null || rawPrice === undefined || rawPrice === ""
          ? null
          : Number(rawPrice);

      const price =
        parsedPrice !== null && Number.isFinite(parsedPrice)
          ? parsedPrice
          : null;

      const inventoryRow = clientItem.operationalMenuItemId
        ? inventory.find(
            (row) => row.menuItemId === clientItem.operationalMenuItemId
          )
        : undefined;

      const mapped = inventoryRow ? toMenuItem(inventoryRow) : null;

      return {
        code: clientItem.clientItemCode ?? mapped?.code ?? "",
        name: clientItem.name,
        category: clientItem.category || mapped?.category || "Uncategorized",
        price,
        gst: clientItem.gstRate ?? mapped?.gst ?? "0",
        active: clientItem.isActive ? "Y" : "N",
        image: mapped?.image ?? "",
        menuItemId:
          mapped?.menuItemId ?? clientItem.operationalMenuItemId ?? "",
        inventoryId: mapped?.inventoryId ?? "",
        stockCount: mapped?.stockCount ?? 0,
        dailyLimit: mapped?.dailyLimit ?? null,
        dailySold: mapped?.dailySold ?? 0,
        clientMenuItemId: clientItem.id,
        operationalMenuItemId: clientItem.operationalMenuItemId,
        isAvailable: branchPrice?.isAvailable ?? false,
        inventoryAvailable: Boolean(inventoryRow?.isAvailable),
      };
    });
  }, [clientMenu, data.byOutlet, selectedBranch]);

  const categories = useMemo(() => {
    const unique = Array.from(
      new Set(
        currentMenu
          .map((item) => item.category)
          .filter((value) => value && value !== "All")
      )
    );

    return ["All", ...unique];
  }, [currentMenu]);
  const filteredMenu = useMemo(() => {
    return currentMenu.filter((item) => {
      const matchesCategory =
        category === "All" || item.category === category;

      const matchesSearch =
        item.name.toLowerCase().includes(search.toLowerCase()) ||
        item.code.toLowerCase().includes(search.toLowerCase());

      return matchesCategory && matchesSearch;
    });
  }, [currentMenu, category, search]);

  /* -------------------------------------------------------
     BRANCH FILTERED ORDERS
  ------------------------------------------------------- */

  const branchOrders = useMemo(() => {
    if (selectedBranch === ALL_BRANCHES) return orders;

    return orders.filter(
      (order) => order.branchId === selectedBranch
    );
  }, [orders, selectedBranch]);

  const todayOrders = branchOrders.filter(
    (order) => businessDay(order.createdAt) === businessDay()
  );

  const todaySales = todayOrders.reduce(
    (total, order) =>
      order.status === "CANCELLED" ? total : total + order.total,
    0
  );

  const pendingOrders = branchOrders.filter((order) =>
    OPEN_STATUSES.includes(order.status)
  );

  const activeMenuCount = currentMenu.filter(isActive).length;

  const historyCapped = Object.values(data.byOutlet).some(
    (outlet) => outlet.historyCapped
  );

  /* -------------------------------------------------------
     CART CALCULATIONS
  ------------------------------------------------------- */

  // Cart details are rebuilt from the latest client menu and inventory.
  const cart: ClientCartLine[] = cartEntries.flatMap((entry) => {
    const item = currentMenu.find(
      (menuItem) => menuItem.clientMenuItemId === entry.clientMenuItemId
    );

    if (
      !item ||
      item.price === null ||
      !item.operationalMenuItemId ||
      !item.inventoryAvailable
    ) {
      return [];
    }

    return [
      {
        clientMenuItemId: item.clientMenuItemId,
        operationalMenuItemId: item.operationalMenuItemId,
        menuItemId: item.menuItemId,
        name: item.name,
        price: item.price,
        gst: Number(item.gst) || 0,
        quantity: entry.quantity,
      },
    ];
  });

  const subtotal = cart.reduce(
    (total, item) => total + item.price * item.quantity,
    0
  );

  const gstAmount = cart.reduce(
    (total, item) =>
      total + (item.price * item.quantity * item.gst) / 100,
    0
  );

  const grandTotal = subtotal + gstAmount;

  const itemCount = cart.reduce(
    (total, item) => total + item.quantity,
    0
  );

  function getQuantity(clientMenuItemId: string): number {
    return (
      cart.find((item) => item.clientMenuItemId === clientMenuItemId)
        ?.quantity ?? 0
    );
  }

  function addToCart(item: OrderingMenuItem) {
    if (!selectedBranch || selectedBranch === ALL_BRANCHES) {
      setNotice("Select an individual branch before creating an order.");
      return;
    }

    if (
      item.active !== "Y" ||
      item.price === null ||
      !item.isAvailable ||
      !item.inventoryAvailable ||
      !item.operationalMenuItemId
    ) {
      setNotice("This item is unavailable for ordering in this branch.");
      return;
    }

    if (getQuantity(item.clientMenuItemId) >= remaining(item)) {
      setNotice(`Only ${remaining(item)} of ${item.name} can be ordered.`);
      return;
    }

    setCart((previous) => {
      const existing = previous.find(
        (line) => line.clientMenuItemId === item.clientMenuItemId
      );

      if (existing) {
        return previous.map((line) =>
          line.clientMenuItemId === item.clientMenuItemId
            ? { ...line, quantity: line.quantity + 1 }
            : line
        );
      }

      return [
        ...previous,
        { clientMenuItemId: item.clientMenuItemId, quantity: 1 },
      ];
    });
  }

  function changeQuantity(clientMenuItemId: string, change: number) {
    const item = currentMenu.find(
      (menuItem) => menuItem.clientMenuItemId === clientMenuItemId
    );

    if (change > 0) {
      if (
        !item ||
        item.active !== "Y" ||
        !item.isAvailable ||
        !item.inventoryAvailable ||
        !item.operationalMenuItemId
      ) {
        setNotice("This item is unavailable for ordering in this branch.");
        return;
      }

      if (getQuantity(clientMenuItemId) >= remaining(item)) {
        setNotice(`Only ${remaining(item)} of ${item.name} can be ordered.`);
        return;
      }
    }

    setCart((previous) =>
      previous
        .map((line) =>
          line.clientMenuItemId === clientMenuItemId
            ? { ...line, quantity: line.quantity + change }
            : line
        )
        .filter((line) => line.quantity > 0)
    );
  }
  /* -------------------------------------------------------
     BRANCH SWITCHING
  ------------------------------------------------------- */

  function changeBranch(branchId: string) {
    setSelectedBranch(branchId);
    setSelectedStation("");
    setCart([]);
    setCustomer("");
    setPhone("");
    setCustomerNameError("");
    setPhoneError("");
    setSearch("");
    setCategory("All");
    setShowCheckout(false);

    setNotice(
      branchId === ALL_BRANCHES
        ? "Showing combined information for all branches."
        : `Switched to ${getBranchName(branchId)} branch.`
    );
  }

  /* -------------------------------------------------------
     PRINT FUNCTIONS
  ------------------------------------------------------- */

  function printReceipt(
    order: Order,
    type: "token" | "bill" | "kitchen"
  ) {
    setPrintOrderId(order.id);
    setPrintType(type);

    setTimeout(() => {
      window.print();
    }, 300);
  }

  function printDayClose() {
    setPrintOrderId("");
    setPrintType("dayclose");

    setTimeout(() => {
      window.print();
    }, 300);
  }

  /* -------------------------------------------------------
     CUSTOMER DETAILS VALIDATION
  ------------------------------------------------------- */

  function validateCustomerDetails(): boolean {
    let valid = true;

    const trimmedName = customer.trim();
    const cleanedPhone = phone.replace(/\D/g, "");

    if (!trimmedName) {
      setCustomerNameError("Customer name is required.");
      valid = false;
    } else if (trimmedName.length < 2) {
      setCustomerNameError("Please enter a valid customer name.");
      valid = false;
    } else {
      setCustomerNameError("");
    }

    if (!cleanedPhone) {
      setPhoneError("Phone number is required.");
      valid = false;
    } else if (cleanedPhone.length !== 10) {
      setPhoneError("Enter a valid 10-digit phone number.");
      valid = false;
    } else {
      setPhoneError("");
    }

    return valid;
  }

  /* -------------------------------------------------------
     CREATE ORDER
  ------------------------------------------------------- */

  function errorText(error: unknown): string {
    return error instanceof Error ? error.message : "Something went wrong.";
  }

  async function payOnline(order: { id: string; branchId: string; customer?: string; phone?: string }) {
    setBusyId(order.id);
    try {
      const start = await startOrderPayment(token, order.id);
      const proof = await openCheckout(start, {
        description: "Food order",
        name: order.customer,
        phone: order.phone,
      });
      const result = await verifyPayment(token, proof);
      setNotice(
        result.needsRefund
          ? "Money was received but this order could not take it. Check the order and refund as per policy."
          : "Online payment received and verified."
      );
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusyId("");
      await data.refreshOutlet(order.branchId);
    }
  }

  async function createOrder() {
    if (submittingRef.current) return;

    if (!validateCustomerDetails()) {
      setShowCheckout(false);
      return;
    }

    if (!selectedBranch || selectedBranch === ALL_BRANCHES) {
      setNotice("Please select an individual branch first.");
      return;
    }

    if (!selectedOutlet) {
      setNotice("Selected branch is not connected to the backend.");
      return;
    }

    if (cart.length === 0) {
      setNotice("Please add at least one item.");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);

    const outletId = selectedBranch;

    const items = cart.map(({ clientMenuItemId, quantity }) => ({
      clientMenuItemId,
      quantity,
    }));

    const details = {
      customerName: customer.trim(),
      customerPhone: phone.replace(/\D/g, ""),
      paymentMode: payment,
      source: orderSource,
      orderType: channel,
    };

    const signature = JSON.stringify([outletId, items, details]);

    if (requestRef.current.signature !== signature) {
      requestRef.current = {
        signature,
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`,
      };
    }

    try {
      const created = await createOrderRequest(token, outletId, items, {
        clientRequestId: requestRef.current.id,
        ...details,
      });

      requestRef.current = { signature: "", id: "" };
      data.applyOrder(created);

      setCart([]);
      setCustomer("");
      setPhone("");
      setCustomerNameError("");
      setPhoneError("");
      setShowCheckout(false);
      setNotice(`Order ${created.id} created successfully.`);

      await data.refreshOutlet(outletId);

      // The order exists either way; an unfinished payment can be retried from Orders.
      if (details.paymentMode === "Online") {
        await payOnline({
          id: created.id,
          branchId: outletId,
          customer: details.customerName,
          phone: details.customerPhone,
        });
      }

      setPrintOrderId(created.id);
      setPrintType("token");
      setTimeout(() => window.print(), 500);
    } catch (error) {
      setShowCheckout(false);

      const unknown =
        error instanceof ApiError &&
        (error.status === 0 || error.status >= 500);

      setNotice(
        unknown
          ? "Could not confirm the order. Check the Orders page, or submit again: it will not be duplicated."
          : errorText(error)
      );

      void data.refreshOutlet(outletId);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }
  /* -------------------------------------------------------
     ORDER STATUS
  ------------------------------------------------------- */

  async function updateOrderStatus(order: Order, status: OrderStatus) {
    if (busyId || status === order.status) return;

    if (
      status === "CANCELLED" &&
      !window.confirm(`Cancel order #${order.token}? Stock will be restored.`)
    ) {
      return;
    }

    setBusyId(order.id);
    try {
      const updated =
        status === "CANCELLED"
          ? await cancelOrderRequest(token, order.id)
          : await setOrderStatus(token, order.id, status);
      data.applyOrder(updated);
      setNotice(`Order status updated to ${status}.`);
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      await Promise.all([
        data.refreshOutlet(order.branchId),
        data.refreshQueue(),
      ]);
      setBusyId("");
    }
  }

  /* -------------------------------------------------------
     NAVIGATION
  ------------------------------------------------------- */

  const navigation: {
    heading: string;
    items: { name: Page; icon: string }[];
  }[] = [
    {
      heading: "OVERVIEW",
      items: [{ name: "Dashboard", icon: "▦" }],
    },
    {
      heading: "OPERATIONS",
      items: [
        { name: "New Order", icon: "＋" },
        { name: "Orders", icon: "▤" },
        { name: "Kitchen Display", icon: "♨" },
      ],
    },
    ...(canAccessPongal
      ? [
          {
            heading: "FESTIVAL MANAGEMENT",
            items: [{ name: "Pongal Bookings" as Page, icon: "🌾" }],
          },
        ]
      : []),
    {
      heading: "MANAGEMENT",
      items: [
        { name: "Menu Management", icon: "⚒" },
        { name: "Reports", icon: "▥" },
      ],
    },
  ];
  function navigate(nextPage: Page) {
    if (nextPage === "Pongal Bookings" && !canAccessPongal) {
      setPage("Dashboard");
      setNotice("You do not have permission to access Pongal Bookings.");
      return;
    }

    setPage(nextPage);
    setNotice("");
  }

  /* -------------------------------------------------------
     COMMON COMPONENTS
  ------------------------------------------------------- */

  function StatCard({
    label,
    value,
    note,
    icon,
  }: {
    label: string;
    value: string;
    note: string;
    icon: string;
  }) {
    return (
      <div className="stat-card">
        <div className="stat-top">
          <span>{label}</span>
          <span className="stat-icon">{icon}</span>
        </div>
        <strong className="stat-value">{value}</strong>
        <span className="stat-note">{note}</span>
      </div>
    );
  }

  function StatusPill({ status }: { status: string }) {
    return (
      <span
        className={`status-pill ${STATUS_CLASS[status] ?? status.toLowerCase()}`}
      >
        {status}
      </span>
    );
  }

  function EmptyState({
    title,
    message,
  }: {
    title: string;
    message: string;
  }) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon">▤</div>
        <strong>{title}</strong>
        <p>{message}</p>
      </div>
    );
  }

  /* -------------------------------------------------------
     DASHBOARD
  ------------------------------------------------------- */

  function DashboardPage() {
    return (
      <>
        <div className="page-heading">
          <div>
            <div className="eyebrow">OVERVIEW</div>
            <h1>Dashboard</h1>
            <p>
              {selectedBranch === ALL_BRANCHES
                ? "Combined performance across all branches."
                : `${getBranchName(selectedBranch)} branch overview.`}
            </p>
          </div>

          <button
            className="primary-button"
            onClick={() => navigate("New Order")}
          >
            + Create New Order
          </button>
        </div>

        <div className="stats-grid">
          <StatCard
            label="Today's Orders"
            value={String(todayOrders.length)}
            note="Orders received today"
icon="▤"
          />
          <StatCard
            label="Today's Sales"
            value={money(todaySales)}
            note="Total sales today"
icon="₹"
          />
          <StatCard
            label="Pending Orders"
            value={String(pendingOrders.length)}
            note="Orders in progress"
icon="◷"
          />
          <StatCard
            label="Active Menu Items"
            value={String(activeMenuCount)}
            note="Available menu items"
icon="◉"
          />
        </div>

        <div className="dashboard-grid">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>Recent Orders</h2>
                <p>Latest orders for the selected view</p>
              </div>

              <button
                className="text-button"
                onClick={() => navigate("Orders")}
              >
                View All
              </button>
            </div>

            {branchOrders.length === 0 ? (
              <EmptyState
                title="No orders yet"
                message="New orders will appear here."
              />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>ORDER</th>
                      {selectedBranch === ALL_BRANCHES && <th>BRANCH</th>}
                      <th>CUSTOMER</th>
                      <th>SOURCE</th>
                      <th>TIME</th>
                      <th>AMOUNT</th>
                      <th>STATUS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {branchOrders.slice(0, 7).map((order) => (
                      <tr key={order.id}>
                        <td className="strong-cell">
                          {order.id}
                          <span className="table-sub">
                            Token #{order.token}
                          </span>
                        </td>

                        {selectedBranch === ALL_BRANCHES && (
                          <td>{order.branchName}</td>
                        )}

                        <td>{order.customer}</td>
                        <td>{order.source}</td>
                        <td>{dateLabel(order.createdAt)}</td>
                        <td className="strong-cell">
                          {money(order.total)}
                        </td>
                        <td>
                          <StatusPill status={order.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel quick-panel">
            <div className="panel-heading">
              <div>
                <h2>Quick Actions</h2>
                <p>Manage restaurant operations</p>
              </div>
            </div>

            <button
              className="quick-action"
              onClick={() => navigate("New Order")}
            >
<span className="quick-icon red">＋</span>
              <span>
                <strong>New Order</strong>
                <small>Create a customer order</small>
              </span>
<b>›</b>
            </button>

            <button
              className="quick-action"
              onClick={() => navigate("Kitchen Display")}
            >
<span className="quick-icon orange">♨</span>
              <span>
                <strong>Kitchen Display</strong>
                <small>Track kitchen preparation</small>
              </span>
<b>›</b>
            </button>

            <button
              className="quick-action"
              onClick={() => navigate("Menu Management")}
            >
<span className="quick-icon blue">⚙</span>
              <span>
                <strong>Manage Menu</strong>
                <small>Update prices and availability</small>
              </span>
<b>›</b>
            </button>

            {canAccessPongal && (
              <button
                className="quick-action"
                onClick={() => navigate("Pongal Bookings")}
              >
<span className="quick-icon orange">🌾</span>
                <span>
                  <strong>Pongal Special</strong>
                  <small>Manage festival bookings</small>
                </span>
<b>›</b>
              </button>
            )}

            <div className="info-banner">
<span>ℹ</span>
              <div>
                <strong>Centralized Branch Management</strong>
                <p>
                  Select a branch from the sidebar to manage its
                  menu, prices, availability and orders independently.
                </p>
              </div>
            </div>
          </section>
        </div>
      </>
    );
  }

  /* -------------------------------------------------------
     NEW ORDER PAGE
  ------------------------------------------------------- */

  function NewOrderPage() {
    if (selectedBranch === ALL_BRANCHES) {
      return (
        <>
          <div className="page-heading">
            <div>
              <div className="eyebrow">OPERATIONS</div>
              <h1>New Order</h1>
              <p>Create an order for a specific branch.</p>
            </div>
          </div>

          <section className="panel">
            <EmptyState
              title="Select a branch"
              message="Choose an individual branch from the sidebar before creating an order."
            />
          </section>
        </>
      );
    }

    return (
      <>
        <div className="page-heading">
          <div>
            <div className="eyebrow">OPERATIONS</div>
            <h1>New Order</h1>
            <p>Create an order for {getBranchName(selectedBranch)}.</p>
          </div>

          <span className="order-page-tag">
            {getBranchName(selectedBranch)} Branch
          </span>
        </div>

        <div className="order-layout">
          <section className="menu-section">
            <div className="menu-toolbar">
              <div className="search-box">
                <span>⌕</span>
                <input
                  placeholder="Search menu items..."
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />

                {search && (
                  <button onClick={() => setSearch("")}>×</button>
                )}
              </div>

              <span className="result-count">
                {filteredMenu.length} items
              </span>
            </div>

            <div className="category-strip">
              {categories.map((value) => (
                <button
                  key={value}
                  className={`category-chip ${
                    category === value ? "active" : ""
                  }`}
                  onClick={() => setCategory(value)}
                >
                  {value === "All" ? "All Items" : value}
                </button>
              ))}
            </div>

            {filteredMenu.length === 0 ? (
              <section className="panel">
                <EmptyState
                  title="No menu items found"
                  message="Try a different search or category."
                />
              </section>
            ) : (
              <div className="menu-grid">
                {filteredMenu.map((item) => {
                  const available =
                    canCreateOrders && isActive(item) && item.price !== null && item.isAvailable && item.inventoryAvailable && item.operationalMenuItemId !== null;

                  return (
                    <article
                      className="menu-card"
                      key={item.clientMenuItemId}
                    >
                      <div className="menu-image-wrap">
                        <img
                          src={item.image || NO_IMAGE}
                          alt={item.name}
                          onError={(event) => {
                            event.currentTarget.src = NO_IMAGE;
                          }}
                        />

                        <span className="veg-indicator">
                          <i />
                          VEG
                        </span>
                      </div>

                      <div className="menu-card-body">
                        <div className="menu-category">
                          {item.category}
                        </div>

                        <h3>{item.name}</h3>

                        <div className="menu-card-bottom">
                          <div>
                            <strong>
                              {item.price === null
                                ? "Price unavailable"
                                : money(item.price)}
                            </strong>
                            <small>
                              GST {item.gst || 0}% · {remaining(item)} left
                            </small>
                          </div>

                          <button
                            className="add-button"
                            disabled={!available}
                            onClick={() => addToCart(item)}
                          >
                            {available
                              ? getQuantity(item.clientMenuItemId) > 0
                                ? `Added (${getQuantity(item.clientMenuItemId)})`
                                : "+ Add"
                              : remaining(item) === 0
                                ? "Sold out"
                                : "Unavailable"}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <aside className="cart-panel">
            <div className="cart-heading">
              <div>
                <h2>Current Order</h2>
                <p>
                  {getBranchName(selectedBranch)} · {itemCount} items
                </p>
              </div>
              <span className="cart-icon">🛒</span>
            </div>

            <label className="field-label">CUSTOMER NAME *</label>
            <input
              className="form-input"
              type="text"
              placeholder="Enter customer name"
              value={customer}
              onChange={(event) => {
                setCustomer(event.target.value);
                setCustomerNameError("");
              }}
            />

            {customerNameError && (
              <p className="validation-error">
                {customerNameError}
              </p>
            )}

            <label className="field-label">PHONE NUMBER *</label>
            <input
              className="form-input"
              type="tel"
              placeholder="Enter 10-digit phone number"
              value={phone}
              maxLength={10}
              onChange={(event) => {
                const value = event.target.value
                  .replace(/\D/g, "")
                  .slice(0, 10);

                setPhone(value);
                setPhoneError("");
              }}
            />

            {phoneError && (
              <p className="validation-error">
                {phoneError}
              </p>
            )}

            <label className="field-label">ORDER SOURCE *</label>
            <select
              className="form-input"
              value={orderSource}
              onChange={(event) =>
                setOrderSource(event.target.value as OrderSource)
              }
            >
              <option value="Counter">Counter</option>
              <option value="Captain">Captain</option>
              <option value="Table QR">Table QR</option>
              <option value="Order Desk">Order Desk</option>
            </select>

            <label className="field-label">ORDER TYPE</label>
            <select
              className="form-input"
              value={channel}
              onChange={(event) =>
                setChannel(event.target.value as OrderType)
              }
            >
              <option value="Dine In">Dine In</option>
              <option value="Takeaway">Takeaway</option>
              <option value="Parcel">Parcel</option>
            </select>

            <div className="cart-items">
              {cart.length === 0 ? (
                <div className="empty-cart">
                  <div>🛒</div>
                  <strong>Your cart is empty</strong>
                  <span>Add menu items to start an order.</span>
                </div>
              ) : (
                cart.map((item) => (
                  <div className="cart-line" key={item.clientMenuItemId}>
                    <div className="cart-line-info">
                      <strong>{item.name}</strong>
                      <span>
                        {money(item.price)} ×
                      </span>
                    </div>

                    <div className="quantity-control">
                      <button onClick={() => changeQuantity(item.clientMenuItemId, -1)}>
                        -
                      </button>
                      <span>{item.quantity}</span>
                      <button onClick={() => changeQuantity(item.clientMenuItemId, 1)}>
                        +
                      </button>
                    </div>

                    <strong className="line-total">
                      {money(item.price * item.quantity)}
                    </strong>
                  </div>
                ))
              )}
            </div>

            <div className="cart-summary">
              <div>
                <span>Subtotal</span>
                <strong>{money(subtotal)}</strong>
              </div>
              <div>
                <span>GST</span>
                <strong>{money(gstAmount)}</strong>
              </div>
              <div className="grand-total">
                <span>Total</span>
                <strong>{money(grandTotal)}</strong>
              </div>
            </div>

            {cart.length > 0 && (
              <button className="text-button" onClick={() => setCart([])}>
                Clear cart
              </button>
            )}

            <button
              className="primary-button checkout-button"
              disabled={cart.length === 0 || submitting}
              onClick={() => {
                if (validateCustomerDetails()) {
                  setShowCheckout(true);
                }
              }}
            >
              Proceed to Checkout
            </button>

            <p className="cart-disclaimer">
              Source: {orderSource} · Type: {channel}
            </p>
          </aside>
        </div>
      </>
    );
  }

  /* -------------------------------------------------------
     ORDERS PAGE
  ------------------------------------------------------- */

  function OrdersPage() {
    return (
      <>
        <div className="page-heading">
          <div>
            <div className="eyebrow">OPERATIONS</div>
            <h1>Orders</h1>
            <p>
              {selectedBranch === ALL_BRANCHES
                ? "Orders from all branches."
                : `Orders from ${getBranchName(selectedBranch)}.`}
            </p>
          </div>

          <button
            className="primary-button"
            onClick={() => navigate("New Order")}
            disabled={selectedBranch === ALL_BRANCHES}
          >
            + New Order
          </button>
        </div>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Order History</h2>
              <p>
                {branchOrders.length} total orders
                {historyCapped ? " (latest history only)" : ""}
              </p>
            </div>
          </div>

          {branchOrders.length === 0 ? (
            <EmptyState
              title="No orders found"
              message="Orders created for this branch will appear here."
            />
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>ORDER ID</th>
                    {selectedBranch === ALL_BRANCHES && <th>BRANCH</th>}
                    <th>CUSTOMER</th>
                    <th>SOURCE</th>
                    <th>ORDER TYPE</th>
                    <th>ITEMS</th>
                    <th>DATE</th>
                    <th>PAYMENT</th>
                    <th>AMOUNT</th>
                    <th>STATUS</th>
                    <th>ACTIONS</th>
                  </tr>
                </thead>

                <tbody>
                  {branchOrders.map((order) => (
                    <tr key={order.id}>
                      <td className="strong-cell">
                        {order.id}
                        <span className="table-sub">
                          Token #{order.token}
                        </span>
                      </td>

                      {selectedBranch === ALL_BRANCHES && (
                        <td>{order.branchName}</td>
                      )}

                      <td>{order.customer}</td>
                      <td>{order.source}</td>
                      <td>{order.channel}</td>
                      <td>
                        {order.items.reduce(
                          (sum, item) => sum + item.quantity,
                          0
                        )}
                      </td>
                      <td>{dateLabel(order.createdAt)}</td>
                      <td>
                        {order.payment}
                        {order.paidOnline && " · Paid online"}
                      </td>
                      <td className="strong-cell">
                        {money(order.total)}
                      </td>
                      <td>
                        <StatusPill status={order.status} />
                      </td>
                      <td>
                        <div className="table-actions">
                          <button onClick={() => printReceipt(order, "token")}>
                            Token
                          </button>
                          <button onClick={() => printReceipt(order, "bill")}>
                            Bill
                          </button>
                          {onlinePayments && canCreateOrders && !order.paidOnline && order.status !== "CANCELLED" && (
                            <button disabled={busyId !== ""} onClick={() => void payOnline(order)}>
                              {busyId === order.id ? "Paying..." : "Pay Online"}
                            </button>
                          )}
                          <button onClick={() => printReceipt(order, "kitchen")}>
                            Kitchen
                          </button>
                          {canUpdateOrders &&
                            NEXT_STATUS[order.status].includes("CANCELLED") && (
                              <button
                                disabled={busyId !== ""}
                                onClick={() => updateOrderStatus(order, "CANCELLED")}
                              >
                                Cancel
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </>
    );
  }

  /* -------------------------------------------------------
     KITCHEN DISPLAY
  ------------------------------------------------------- */

  function KitchenPage() {
    // A station queue holds only that station's items.
    const kitchenOrders: Order[] = selectedStation
      ? data.queue.flatMap((queued) => {
          const full = branchOrders.find((order) => order.id === queued.id);
          const source = toOrders([queued], getBranchName(queued.outletId), false)[0];
          const order: Order = full ? { ...full, items: source.items } : source;
          return OPEN_STATUSES.includes(order.status) ? [order] : [];
        })
      : branchOrders.filter((order) => OPEN_STATUSES.includes(order.status));

    return (
      <>
        <div className="page-heading">
          <div>
            <div className="eyebrow">OPERATIONS</div>
            <h1>Kitchen Display</h1>
            <p>
              {selectedBranch === ALL_BRANCHES
                ? "Kitchen tickets across all branches."
                : `${getBranchName(selectedBranch)} kitchen tickets.`}
            </p>
          </div>

          <span className="live-indicator">
            <i />
            {data.live ? "LIVE ORDER VIEW" : "REFRESHING EVERY 20s"}
          </span>
        </div>

        {selectedBranch !== ALL_BRANCHES && data.stations.length > 0 && (
          <select
            className="form-input"
            aria-label="Kitchen station"
            value={selectedStation}
            onChange={(event) => setSelectedStation(event.target.value)}
            style={{ maxWidth: "240px", marginBottom: "16px" }}
          >
            <option value="">All stations</option>
            {data.stations.map((station) => (
              <option key={station.id} value={station.id}>
                {station.name}
              </option>
            ))}
          </select>
        )}

        <div className="kitchen-summary">
          <div>
            <strong>
              {kitchenOrders.filter((order) => order.status === "PENDING").length}
            </strong>
            <span>New Orders</span>
          </div>
          <div>
            <strong>
              {kitchenOrders.filter((order) => order.status === "ACCEPTED").length}
            </strong>
            <span>Accepted</span>
          </div>
          <div>
            <strong>
              {kitchenOrders.filter((order) => order.status === "PREPARING").length}
            </strong>
            <span>Preparing</span>
          </div>
          <div>
            <strong>
              {kitchenOrders.filter((order) => order.status === "READY").length}
            </strong>
            <span>Ready</span>
          </div>
        </div>

        {kitchenOrders.length === 0 ? (
          <section className="panel">
            <EmptyState
              title="No active kitchen orders"
              message="New orders will appear here."
            />
          </section>
        ) : (
          <div className="kitchen-grid">
            {kitchenOrders.map((order) => (
              <article className="kitchen-ticket" key={order.id}>
                <div className="ticket-top">
                  <div>
                    <div className="ticket-label">TOKEN NUMBER</div>
                    <h2>#{order.token}</h2>
                  </div>
                  <StatusPill status={order.status} />
                </div>

                <div className="ticket-customer">{order.customer}</div>
                <div className="ticket-time">
                  {order.source || "Counter"} · {order.channel} ·{" "}{order.branchName} · {dateLabel(order.createdAt)}
                </div>

                <div className="ticket-items">
                  {order.items.map((item, index) => (
                    <div key={`${item.menuItemId}-${index}`}>
                      <strong>{item.quantity} ×</strong>

                  <span>{item.name}</span>
                    </div>
                  ))}
                </div>

                <div className="ticket-footer">
                  <strong>{money(order.total)}</strong>

                  <div className="table-actions">
                    <button onClick={() => printReceipt(order, "kitchen")}>
                      Print Ticket
                    </button>

                    <select
                      value={order.status}
                      disabled={!canUpdateOrders || busyId !== ""}
                      onChange={(event) =>
                        updateOrderStatus(order, event.target.value as OrderStatus)
                      }
                    >
                      <option value={order.status}>{order.status}</option>
                      {NEXT_STATUS[order.status].map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </>
    );
  }

  /* -------------------------------------------------------
     MENU MANAGEMENT
  ------------------------------------------------------- */

  function MenuManagementPage() {
    return (
      <>
        <div className="page-heading">
          <div>
            <div className="eyebrow">MANAGEMENT</div>
            <h1>Menu Management</h1>
            <p>Manage menu imports, prices and availability by branch.</p>
          </div>

          <span className="order-page-tag">
            {selectedBranch === ALL_BRANCHES
              ? "All Branches"
              : `${getBranchName(selectedBranch)} Branch`}
          </span>
        </div>

        {selectedBranch === ALL_BRANCHES || !selectedBranch ? (
          <section className="panel">
            <EmptyState
              title="Select an individual branch"
              message="Choose a branch from the sidebar to import and manage its menu."
            />
          </section>
        ) : (
          <>
            <div className="info-banner">
              <span>ℹ</span>
              <div>
                <strong>Branch-specific menu management</strong>
                <p>
                  Import menu data and manage client menu prices and
                  availability for the selected branch.
                </p>
              </div>
            </div>

            {canEditMenu && (
              <MenuImport
                key={selectedBranch}
                token={token}
                outletId={selectedBranch}
                onDone={() => void data.refreshOutlet(selectedBranch)}
              />
            )}

            {staff.role !== "KITCHEN" && (
              <ClientMenu
                key={selectedBranch}
                token={token}
                outletId={selectedBranch}
                canEdit={canEditMenu}
                inventory={data.byOutlet[selectedBranch]?.inventory ?? []}
                onInventoryChanged={() => void data.refreshOutlet(selectedBranch)}
              />
            )}
          </>
        )}
      </>
    );
  }
  /* -------------------------------------------------------
     REPORTS
  ------------------------------------------------------- */

  function ReportsPage() {
    const completedOrders = branchOrders.filter(
      (order) => order.status === "SERVED"
    );

    const completedSales = completedOrders.reduce(
      (sum, order) => sum + order.total,
      0
    );

    const totalItemsSold = branchOrders.reduce(
      (sum, order) =>
        sum +
        order.items.reduce(
          (itemSum, item) => itemSum + item.quantity,
          0
        ),
      0
    );

    const branchSales = branches.map((branch) => {
      const branchOrderList = orders.filter(
        (order) => order.branchId === branch.id
      );

      return {
        ...branch,
        count: branchOrderList.length,
        sales: branchOrderList
          .filter((order) => order.status !== "CANCELLED")
          .reduce((sum, order) => sum + order.total, 0),
      };
    });

    return (
      <>
        <div className="page-heading">
          <div>
            <div className="eyebrow">MANAGEMENT</div>
            <h1>Reports</h1>
            <p>
              {selectedBranch === ALL_BRANCHES
                ? "Combined business performance."
                : `${getBranchName(selectedBranch)} performance.`}
            </p>
          </div>

          <button className="primary-button" onClick={printDayClose}>
            Download Day Close Sheet
          </button>
        </div>

        <div className="stats-grid">
          <StatCard
            label="Total Orders"
            value={String(branchOrders.length)}
            note="Orders recorded"
            icon="▤"
          />
          <StatCard
            label="Total Sales"
            value={money(
              branchOrders
                .filter((order) => order.status !== "CANCELLED")
                .reduce((sum, order) => sum + order.total, 0)
            )}
            note="Excluding cancelled orders"
            icon="₹"
          />
          <StatCard
            label="Completed Sales"
            value={money(completedSales)}
            note="Served orders only"
            icon="✓"
          />
          <StatCard
            label="Items Sold"
            value={String(totalItemsSold)}
            note="Total item quantities"
            icon="◉"
          />
        </div>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Branch Performance</h2>
              <p>Order and sales summary by branch</p>
            </div>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>BRANCH</th>
                  <th>LOCATION</th>
                  <th>TOTAL ORDERS</th>
                  <th>TOTAL SALES</th>
                </tr>
              </thead>

              <tbody>
                {branchSales.map((branch) => (
                  <tr key={branch.id}>
                    <td className="strong-cell">{branch.name}</td>
                    <td>{branch.location}</td>
                    <td>{branch.count}</td>
                    <td className="strong-cell">{money(branch.sales)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel" style={{ marginTop: "20px" }}>
          <div className="panel-heading">
            <div>
              <h2>Order Summary</h2>
              <p>Orders included in the selected report</p>
            </div>
          </div>

          {branchOrders.length === 0 ? (
            <EmptyState
              title="No report data yet"
              message="Create orders to generate sales reports."
            />
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>ORDER</th>
                    {selectedBranch === ALL_BRANCHES && <th>BRANCH</th>}
                    <th>SOURCE</th>
                    <th>DATE</th>
                    <th>PAYMENT</th>
                    <th>AMOUNT</th>
                    <th>STATUS</th>
                  </tr>
                </thead>

                <tbody>
                  {branchOrders.map((order) => (
                    <tr key={order.id}>
                      <td className="strong-cell">{order.id}</td>
                      {selectedBranch === ALL_BRANCHES && (
                        <td>{order.branchName}</td>
                      )}
                      <td>{order.source}</td>
                      <td>{dateLabel(order.createdAt)}</td>
                      <td>{order.payment}</td>
                      <td>{money(order.total)}</td>
                      <td>
                        <StatusPill status={order.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </>
    );
  }

  /* -------------------------------------------------------
     PRINT DOCUMENTS
  ------------------------------------------------------- */

  function Receipt() {
    if (printType !== "dayclose" && !printOrder) return null;

    const order = printOrder;
    const reportOrders = todayOrders;

    const validOrders = reportOrders.filter(
      (item) => item.status !== "CANCELLED"
    );

    const cashSales = validOrders
      .filter((item) => item.payment === "Cash")
      .reduce((sum, item) => sum + item.total, 0);

    const upiSales = validOrders
      .filter((item) => item.payment === "UPI")
      .reduce((sum, item) => sum + item.total, 0);

    const cardSales = validOrders
      .filter((item) => item.payment === "Card")
      .reduce((sum, item) => sum + item.total, 0);

    const cancelledOrders = reportOrders.filter(
      (item) => item.status === "CANCELLED"
    );

    const cancelledAmount = cancelledOrders.reduce(
      (sum, item) => sum + item.total,
      0
    );

    const totalSales = validOrders.reduce((sum, item) => sum + item.total, 0);
    const unrecordedSales = totalSales - cashSales - upiSales - cardSales;

    const outletName =
      selectedBranch === ALL_BRANCHES
        ? "All Branches"
        : getBranchName(selectedBranch);

    return (
      <div className="print-sheet">
        {printType === "dayclose" && (
          <div className="receipt bill-receipt day-close-receipt">
            <h2>ANNAPOORNA TIFFIN & MEALS</h2>
            <h3>Shree Annapoorna Foods Pvt. Ltd.</h3>
            <p>42, Usman Road, T. Nagar, Chennai 600017</p>
            <p>GSTIN: 33XXXXX0000X1ZX</p>
            <p>FSSAI Lic. No.: 1241XXXXXXXXXX</p>

            <hr />

            <h1>DAY CLOSE SHEET</h1>

            <div className="receipt-line">
              <span>Outlet:</span>
              <strong>{outletName}</strong>
            </div>

            <div className="receipt-line">
              <span>Business Date:</span>
              <strong>{businessDay()}</strong>
            </div>

            <div className="receipt-line">
              <span>Opened By:</span>
              <strong>________________</strong>
            </div>

            <div className="receipt-line">
              <span>Closed By:</span>
              <strong>________________</strong>
            </div>

            <hr />

            <h3>SALES SUMMARY</h3>

            <div className="receipt-line">
              <span>Cash Sales</span>
              <strong>{money(cashSales)}</strong>
            </div>

            <div className="receipt-line">
              <span>UPI Sales</span>
              <strong>{money(upiSales)}</strong>
            </div>

            <div className="receipt-line">
              <span>Card Sales</span>
              <strong>{money(cardSales)}</strong>
            </div>

            {unrecordedSales > 0.005 && (
              <div className="receipt-line">
                <span>Payment not recorded on this device</span>
                <strong>{money(unrecordedSales)}</strong>
              </div>
            )}

            <div className="receipt-line">
              <span>AC Hall Bills</span>
              <strong>________________</strong>
            </div>

            <div className="receipt-line">
              <span>Refunds</span>
              <strong>Not recorded</strong>
            </div>

            <div className="receipt-line">
              <span>Cancelled Orders</span>
              <strong>{cancelledOrders.length}</strong>
            </div>

            <div className="receipt-line">
              <span>Cancelled Amount</span>
              <strong>{money(cancelledAmount)}</strong>
            </div>

            <hr />

            <div className="receipt-total receipt-grand">
              <span>Total Sales</span>
              <strong>{money(totalSales)}</strong>
            </div>

            <p>Total Orders: {reportOrders.length}</p>

            <hr />

            <h3>SOLD-OUT ITEMS / TIME</h3>

            <p>1. __________________________________</p>
            <p>2. __________________________________</p>
            <p>3. __________________________________</p>

            <hr />

            <p>Outlet Manager: __________________</p>
            <p>Cashier: __________________________</p>

            <hr />

            <p>
              Reminder: Phone totals to Lakshmi (Accounts)
              before 11 PM.
            </p>

            <p className="receipt-thanks">
              End of Day Report
            </p>
          </div>
        )}

        {printType !== "dayclose" && order && (
          <div
            className={`receipt ${
              printType === "token"
                ? "token-receipt"
                : "bill-receipt"
            }`}
          >
            <h2>ANNAPOORNA TIFFIN & MEALS</h2>
            <h3>Shree Annapoorna Foods Pvt. Ltd.</h3>

            <p>42, Usman Road, T. Nagar, Chennai 600017</p>
            <p>GSTIN: 33XXXXX0000X1ZX</p>
            <p>FSSAI Lic. No.: 1241XXXXXXXXXX</p>

            <hr />

            {printType === "token" && (
              <>
                <p>Outlet: {order.branchName}</p>

                <h1 className="token-number">
                  TOKEN NO: {order.token}
                </h1>

                <p>Order: {order.id}</p>
                <p>Date: {dateLabel(order.createdAt)}</p>
                <p>
                  Time: {new Date(order.createdAt).toLocaleTimeString("en-IN")}
                </p>
                <p>Customer: {order.customer}</p>
                <p>Order Source: {order.source}</p>
                <p>Order Type: {order.channel}</p>
                <p>Cashier: Admin</p>

                <hr />

                <div className="receipt-table-head">
                  <span>Item</span>
                  <span>Qty</span>
                  <span>Amount</span>
                </div>

                {order.items.map((item, index) => (
                  <div
                    className="receipt-table-row"
                    key={`${item.menuItemId}-${index}`}
                  >

                  <span>{item.name}</span>
                    <span>{item.quantity}</span>
                    <span>{money(item.price * item.quantity)}</span>
                  </div>
                ))}

                <hr />

                <div className="receipt-total">
                  <span>Subtotal</span>
                  <strong>{money(order.subtotal)}</strong>
                </div>

                <div className="receipt-total">
                  <span>GST</span>
                  <strong>{money(order.gstAmount)}</strong>
                </div>

                <div className="receipt-total receipt-grand">
                  <span>Total</span>
                  <strong>{money(order.total)}</strong>
                </div>

                <p>Paid By: {order.payment}</p>

                <hr />

                <p className="receipt-thanks">
                  Please collect your order at the counter.
                </p>
                <p>Thank you! Visit Again.</p>
              </>
            )}

            {printType === "bill" && (
              <>
                <h1>TAX INVOICE</h1>

                <div className="receipt-line">
                  <span>Invoice No:</span>
                  <strong>{order.id}</strong>
                </div>

                <div className="receipt-line">
                  <span>Token:</span>
                  <strong>#{order.token}</strong>
                </div>

                <div className="receipt-line">
                  <span>Date:</span>
                  <strong>{dateLabel(order.createdAt)}</strong>
                </div>

                <div className="receipt-line">
                  <span>Customer:</span>
                  <strong>{order.customer}</strong>
                </div>

                <div className="receipt-line">
                  <span>Order Source:</span>
                  <strong>{order.source}</strong>
                </div>

                <div className="receipt-line">
                  <span>Order Type:</span>
                  <strong>{order.channel}</strong>
                </div>

                <div className="receipt-line">
                  <span>Payment:</span>
                  <strong>{order.payment}</strong>
                </div>

                <hr />

                <div className="receipt-table-head">
                  <span>Item</span>
                  <span>Qty</span>
                  <span>Amount</span>
                </div>

                {order.items.map((item, index) => (
                  <div
                    className="receipt-table-row"
                    key={`${item.menuItemId}-${index}`}
                  >
                    <span>
                      {item.name}
                      <small>
                        {money(item.price)} · GST {item.gst}%
                      </small>
                    </span>
                    <span>{item.quantity}</span>
                    <span>{money(item.price * item.quantity)}</span>
                  </div>
                ))}

                <hr />

                <div className="receipt-total">
                  <span>Subtotal</span>
                  <strong>{money(order.subtotal)}</strong>
                </div>

                <div className="receipt-total">
                  <span>GST</span>
                  <strong>{money(order.gstAmount)}</strong>
                </div>

                <div className="receipt-total receipt-grand">
                  <span>Grand Total</span>
                  <strong>{money(order.total)}</strong>
                </div>

                <p className="receipt-thanks">
                  Thank you for visiting Annapoorna!
                </p>
                <p>Visit Again</p>
              </>
            )}

            {printType === "kitchen" && (
              <>
                <h1>KITCHEN TICKET</h1>

                <h2>
                  {data.stations.find((s) => s.id === selectedStation)?.name.toUpperCase() ??
                    "GENERAL KITCHEN"}
                </h2>

                <div className="receipt-line">
                  <span>Token:</span>
                  <strong>#{order.token}</strong>
                </div>

                <div className="receipt-line">
                  <span>Outlet:</span>
                  <strong>{order.branchName}</strong>
                </div>

                <div className="receipt-line">
                  <span>Time:</span>
                  <strong>
                    {new Date(order.createdAt).toLocaleTimeString("en-IN")}
                  </strong>
                </div>

                <div className="receipt-line">
                  <span>Order Source:</span>
                  <strong>{order.source}</strong>
                </div>

                <div className="receipt-line">
                  <span>Order Type:</span>
                  <strong>{order.channel}</strong>
                </div>

                <hr />

                <div className="receipt-table-head">
                  <span>Item</span>
                  <span>Qty</span>
                  <span>Notes</span>
                </div>

                {order.items.map((item, index) => (
                  <div
                    className="receipt-table-row"
                    key={`${item.menuItemId}-${index}`}
                  >
                    <strong>{item.name}</strong>
                    <strong>{item.quantity}</strong>
                    <span>—</span>
                  </div>
                ))}

                <hr />

                <p>Cook Initials: __________________</p>
                <p>Time Ready: ____________________</p>

                <hr />

                <p>
                  Spike ticket. Do not throw before day close.
                </p>

                <p>
                  Print only when the kitchen screen is down.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  /* -------------------------------------------------------
     MAIN RENDER
  ------------------------------------------------------- */

  const initials = staff.name
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">A</div>
          <div>
            <div className="brand-name">TableTurn</div>
            <div className="brand-caption">
              RESTAURANT MANAGEMENT
            </div>
          </div>
        </div>

        <div className="outlet-card">
          <div className="outlet-avatar">A</div>

          <div className="outlet-info">
            <strong>Shree Annapoorna</strong>

            <select
              value={selectedBranch}
              disabled={submitting}
              onChange={(event) => changeBranch(event.target.value)}
              aria-label="Select branch"
              style={{
                width: "100%",
                maxWidth: "165px",
                padding: "5px 4px",
                border: "1px solid #526078",
                borderRadius: "5px",
                background: "#202b40",
                color: "#ffffff",
                fontSize: "11px",
              }}
            >
              {branches.length > 1 && (
                <option value={ALL_BRANCHES}>All Branches</option>
              )}
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <nav>
          {navigation.map((group) => (
            <div className="nav-group" key={group.heading}>
              <div className="nav-heading">{group.heading}</div>

              {group.items.map((item) => (
                <button
                  key={item.name}
                  className={`nav-link ${
                    page === item.name ? "selected" : ""
                  }`}
                  onClick={() => navigate(item.name)}
                >
                  <span className="nav-icon">{item.icon}</span>
                  <span>{item.name}</span>

                  {item.name === "Orders" &&
                    pendingOrders.length > 0 && (
                      <span className="nav-count">
                        {pendingOrders.length}
                      </span>
                    )}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="connection-card">
            <span
              className={`connection-dot ${
                backendStatus === "Connected" ? "online" : ""
              }`}
            />

            <div>
              <strong>
                {backendStatus === "Connected"
                  ? "Backend Connected"
                  : backendStatus === "Checking"
                    ? "Checking Backend"
                    : "Backend Offline"}
              </strong>
              <span>API connection status</span>
            </div>
          </div>

          <div className="profile-row">
            <div className="profile-avatar">{initials}</div>
            <div className="profile-details">
              <strong>{staff.name}</strong>
              <span>{staff.role}</span>
            </div>
            <span className="profile-menu">...</span>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>TableTurn</span>
            <span className="crumb-separator">/</span>
            <strong>{page}</strong>
          </div>

          <div className="topbar-right">
            <span className="demo-label">DEMO ENVIRONMENT</span>
            <span className="topbar-date">
              {new Date().toLocaleDateString("en-IN", {
                dateStyle: "medium",
              })}
            </span>
            <div className="topbar-avatar">{initials}</div>
          </div>
        </header>

        <div className="page-content">
          {data.error && (
            <div className="info-banner" role="alert">
              <span>ℹ</span>
              <div>
                <strong>{data.error}</strong>
                <p>
                  <button className="text-button" onClick={() => void data.refreshAll()}>
                    Retry
                  </button>
                </p>
              </div>
            </div>
          )}

          {/* Called as functions so live updates do not remount inputs. */}
          {page === "Dashboard" && DashboardPage()}
          {page === "New Order" && NewOrderPage()}
          {page === "Orders" && OrdersPage()}
          {page === "Kitchen Display" && KitchenPage()}
          {page === "Menu Management" && MenuManagementPage()}
          {page === "Reports" && ReportsPage()}
          {page === "Pongal Bookings" && (
  <Pongal token={token} role={staff.role} />
)}
        </div>
      </main>

      {/* CHECKOUT MODAL */}

      {showCheckout && (
        <div className="modal-backdrop">
          <div className="checkout-modal">
            <div className="modal-heading">
              <div>
                <h2>Confirm Order</h2>
                <p>{getBranchName(selectedBranch)} Branch</p>
              </div>

              <button
                className="close-button"
                onClick={() => setShowCheckout(false)}
              >
                ×
              </button>
            </div>

            <div className="checkout-lines">
              {cart.map((item) => (
                <div key={item.clientMenuItemId}>
                  <span>
                    {item.name} ×
                  </span>
                  <strong>{money(item.price * item.quantity)}</strong>
                </div>
              ))}
            </div>

            <div className="cart-summary modal-summary">
              <div>
                <span>Subtotal</span>
                <strong>{money(subtotal)}</strong>
              </div>
              <div>
                <span>GST</span>
                <strong>{money(gstAmount)}</strong>
              </div>
              <div className="grand-total">
                <span>Grand Total</span>
                <strong>{money(grandTotal)}</strong>
              </div>
            </div>

            <div className="modal-info">
              <p>
                Order Source: <strong>{orderSource}</strong>
              </p>
              <p>
                Order Type: <strong>{channel}</strong>
              </p>
            </div>

            <label className="field-label">PAYMENT METHOD</label>

            <select
              className="form-input"
              value={payment}
              onChange={(event) => setPayment(event.target.value)}
            >
              <option>Cash</option>
              <option>UPI</option>
              <option>Card</option>
              {onlinePayments && <option value="Online">Pay online (Razorpay)</option>}
            </select>

            <div className="modal-info">
              <p>
                This order will be recorded under{" "}
                <strong>{getBranchName(selectedBranch)}</strong>.
              </p>
            </div>

            <button
              className="primary-button checkout-button"
              disabled={submitting}
              onClick={createOrder}
            >
              {submitting ? "Placing order..." : `Confirm Order - ${money(grandTotal)}`}
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="toast-message">
          {notice}
          <button
            onClick={() => setNotice("")}
            style={{
              marginLeft: "12px",
              border: 0,
              background: "transparent",
              color: "white",
              fontSize: "17px",
            }}
          >

          </button>
        </div>
      )}

      {Receipt()}
    </div>
  );
}
