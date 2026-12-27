import { useEffect, useMemo, useState } from "react";
import {
  menuItems as sourceMenuItems,
  getFoodImage,
} from "./menuData";
import "./App.css";
import Pongal from "./Pongal";
import type { LoginResponse } from "./services/auth";
import {
  fetchOutlets,
  fetchClientMenu,
  updateClientMenuItem,
  createOrder as createOrderApi,
} from "./services/api";
import type {
  ClientMenuItemRecord,
  OutletRecord,
  CreateOrderResponse,
} from "./services/api";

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

type OrderSource = "Counter" | "Captain" | "Table QR" | "Order Desk";
type OrderType = "Dine In" | "Takeaway" | "Parcel";

type Branch = {
  id: string;
  name: string;
  shortName: string;
  location: string;
};

type MenuItem = {
  id: string;
  operationalMenuItemId: string | null;
  code: string;
  name: string;
  category: string;
  price: number | null;
  gst: string;
  active: string;
  isAvailable: boolean;
  image: string;
};

type BranchMenuItem = {
  code: string;
  price: number | null;
  active: boolean;
};

type BranchMenus = Record<string, Record<string, BranchMenuItem>>;

type CartLine = {
  clientMenuItemId: string;
  operationalMenuItemId: string;
  code: string;
  name: string;
  price: number;
  gst: number;
  quantity: number;
};

type Order = {
  id: string;
  token: string;
  branchId: string;
  branchName: string;
  customer: string;
  phone: string;
  items: CartLine[];
  subtotal: number;
  gstAmount: number;
  total: number;
  payment: string;
  status: string;
  channel: OrderType;
  source: OrderSource;
  createdAt: string;
};

type PrintType = "token" | "bill" | "kitchen" | "dayclose";

const branches: Branch[] = [
  { id: "tnagar", name: "T. Nagar", shortName: "TNR", location: "Chennai" },
  { id: "mylapore", name: "Mylapore", shortName: "MYL", location: "Chennai" },
  { id: "adyar", name: "Adyar", shortName: "ADY", location: "Chennai" },
  { id: "velachery", name: "Velachery", shortName: "VEL", location: "Chennai" },
  { id: "annanagar", name: "Anna Nagar", shortName: "ANN", location: "Chennai" },
  { id: "omr", name: "OMR", shortName: "OMR", location: "Chennai" },
];

const ALL_BRANCHES = "all";

const ORDERS_STORAGE_KEY = "tableturn_demo_orders";
const BRANCH_MENU_STORAGE_KEY = "tableturn_branch_menu";
const SELECTED_BRANCH_KEY = "tableturn_selected_branch";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  "https://tableturn-backend-staging.onrender.com";

const API_URL = `${API_BASE_URL}/api/v1/health`;

const BRANCH_CODE_MAP: Record<string, string> = {
  tnagar: "MAIN",
  mylapore: "MYL",
  adyar: "ADY",
  velachery: "VEL",
  annanagar: "ANN",
  omr: "OMR",
};

const BRANCH_ID_FROM_CODE: Record<string, string> = {
  MAIN: "tnagar",
  MYL: "mylapore",
  ADY: "adyar",
  VEL: "velachery",
  ANN: "annanagar",
  OMR: "omr",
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

function gstRate(item: MenuItem | CartLine): number {
  const parsed = Number(String(item.gst).replace("%", "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

function isActive(item: MenuItem): boolean {
  return item.active.trim().toUpperCase() === "Y";
}

function getBranchName(branchId: string): string {
  return branches.find((branch) => branch.id === branchId)?.name ?? "T. Nagar";
}

function readOrders(): Order[] {
  try {
    const saved = localStorage.getItem(ORDERS_STORAGE_KEY);
    if (!saved) return [];

    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];

    return parsed.map((order: any) => ({
      ...order,
      branchId: order.branchId || "tnagar",
      branchName: order.branchName || "T. Nagar",
      items: Array.isArray(order.items) ? order.items : [],
      source: order.source || "Counter",
      channel: order.channel || "Dine In",
    }));
  } catch {
    return [];
  }
}

function createInitialBranchMenus(): BranchMenus {
  const result: BranchMenus = {};

  branches.forEach((branch) => {
    result[branch.id] = {};

    sourceMenuItems.forEach((item: MenuItem) => {
      result[branch.id][item.code] = {
        code: item.code,
        price: item.price,
        active: isActive(item),
      };
    });
  });

  return result;
}

function readBranchMenus(): BranchMenus {
  const initial = createInitialBranchMenus();

  try {
    const saved = localStorage.getItem(BRANCH_MENU_STORAGE_KEY);
    if (!saved) return initial;

    const parsed = JSON.parse(saved);
    if (!parsed || typeof parsed !== "object") return initial;

    branches.forEach((branch) => {
      const savedBranch = parsed[branch.id];
      if (!savedBranch || typeof savedBranch !== "object") return;

      sourceMenuItems.forEach((item: MenuItem) => {
        const savedItem = savedBranch[item.code];
        if (!savedItem) return;

        initial[branch.id][item.code] = {
          code: item.code,
          price:
            savedItem.price === null || savedItem.price === ""
              ? null
              : Number.isFinite(Number(savedItem.price))
                ? Number(savedItem.price)
                : item.price,
          active: Boolean(savedItem.active),
        };
      });
    });

    return initial;
  } catch {
    return initial;
  }
}

function readSelectedBranch(): string {
  try {
    const saved = localStorage.getItem(SELECTED_BRANCH_KEY);

    if (
      saved === ALL_BRANCHES ||
      branches.some((branch) => branch.id === saved)
    ) {
      return saved;
    }
  } catch {
    // Use default branch.
  }

  return "tnagar";
}

function dateLabel(date: string): string {
  return new Date(date).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function todayDate(): string {
  return new Date().toLocaleDateString("en-CA");
}

/* -------------------------------------------------------
   MAIN APP
------------------------------------------------------- */

type AppProps = {
  session: LoginResponse["data"];
};

export default function App({ session }: AppProps) {
  const [page, setPage] = useState<Page>("Dashboard");

  const [selectedBranch, setSelectedBranch] =
    useState<string>(readSelectedBranch);

  const [branchMenus] =
    useState<BranchMenus>(readBranchMenus);

  const [orders, setOrders] = useState<Order[]>(readOrders);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [menuSearch, setMenuSearch] = useState("");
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
  const [printOrder, setPrintOrder] = useState<Order | null>(null);
  const [printType, setPrintType] = useState<PrintType>("bill");
  const [showCheckout, setShowCheckout] = useState(false);
  const [orderSubmitting, setOrderSubmitting] = useState(false);

  /* -------------------------------------------------------
     BACKEND MENU STATE
  ------------------------------------------------------- */

  const [apiOutlets, setApiOutlets] = useState<OutletRecord[]>([]);
  const [clientMenu, setClientMenu] =
    useState<ClientMenuItemRecord[]>([]);
  const [clientMenuLoading, setClientMenuLoading] = useState(false);
  const [clientMenuError, setClientMenuError] = useState("");
  const [menuSaving, setMenuSaving] = useState<string | null>(null);
  const [menuPriceDrafts, setMenuPriceDrafts] =
    useState<Record<string, string>>({});

  const canEditClientMenu = ["OWNER", "ADMIN", "MANAGER"].includes(
    String(session.staff.role).toUpperCase()
  );

  const selectedOutlet = apiOutlets.find(
    (outlet) =>
      outlet.code.toUpperCase() === BRANCH_CODE_MAP[selectedBranch]
  );

  /* -------------------------------------------------------
     SAVE LOCAL DATA
  ------------------------------------------------------- */

  useEffect(() => {
    localStorage.setItem(
      BRANCH_MENU_STORAGE_KEY,
      JSON.stringify(branchMenus)
    );
  }, [branchMenus]);

  useEffect(() => {
    localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(orders));
  }, [orders]);

  useEffect(() => {
    localStorage.setItem(SELECTED_BRANCH_KEY, selectedBranch);
  }, [selectedBranch]);

  /* -------------------------------------------------------
     BACKEND HEALTH CHECK
  ------------------------------------------------------- */

  useEffect(() => {
    let mounted = true;

    fetch(API_URL)
      .then((response) => {
        if (!response.ok) throw new Error("Backend unavailable");
        return response.json();
      })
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
     LOAD OUTLETS FROM BACKEND
  ------------------------------------------------------- */

  useEffect(() => {
    let cancelled = false;

    async function loadOutlets() {
      try {
        setClientMenuError("");

        const response = await fetchOutlets(session.token);

        if (!response.success) {
          throw new Error("Unable to load outlets.");
        }

        if (cancelled) return;

        const activeOutlets = response.data.filter(
          (outlet) => outlet.isActive
        );

        setApiOutlets(activeOutlets);

        if (
  session.staff.outletId &&
  !["OWNER", "ADMIN"].includes(session.staff.role.toUpperCase())
) {
          const assignedOutlet = activeOutlets.find(
            (outlet) => outlet.id === session.staff.outletId
          );

          if (!assignedOutlet) {
            throw new Error(
              "Your assigned outlet was not found or is inactive."
            );
          }

          const assignedBranch =
            BRANCH_ID_FROM_CODE[assignedOutlet.code.toUpperCase()];

          if (!assignedBranch) {
            throw new Error(
              "Your assigned outlet is not mapped to a supported branch."
            );
          }

          setSelectedBranch(assignedBranch);
        }
      } catch (error) {
        if (!cancelled) {
          setClientMenuError(
            error instanceof Error
              ? error.message
              : "Unable to load outlets."
          );
        }
      }
    }

    loadOutlets();

    return () => {
      cancelled = true;
    };
  }, [session.token, session.staff.outletId]);

  /* -------------------------------------------------------
     LOAD CLIENT MENU FROM BACKEND
  ------------------------------------------------------- */

  useEffect(() => {
    let cancelled = false;

    async function loadClientMenu() {
      if (selectedBranch === ALL_BRANCHES) {
        setClientMenu([]);
        setMenuPriceDrafts({});
        setClientMenuError("");
        setClientMenuLoading(false);
        return;
      }

      const outlet = apiOutlets.find(
        (item) =>
          item.code.toUpperCase() === BRANCH_CODE_MAP[selectedBranch]
      );

      if (!outlet) {
        if (apiOutlets.length > 0) {
          setClientMenu([]);
          setClientMenuError(
            "This branch does not have a matching active backend outlet."
          );
        }

        return;
      }

      try {
        setClientMenuLoading(true);
        setClientMenuError("");

        const response = await fetchClientMenu(
          session.token,
          outlet.id
        );

        if (cancelled) return;

        setClientMenu(response.data);

        const drafts: Record<string, string> = {};

        response.data.forEach((item) => {
          const price = item.outletPrices[0]?.price;

          drafts[item.id] =
            price === null || price === undefined
              ? ""
              : String(price);
        });

        setMenuPriceDrafts(drafts);
      } catch (error) {
        if (!cancelled) {
          setClientMenu([]);
          setClientMenuError(
            error instanceof Error
              ? error.message
              : "Unable to load the client menu."
          );
        }
      } finally {
        if (!cancelled) {
          setClientMenuLoading(false);
        }
      }
    }

    loadClientMenu();

    return () => {
      cancelled = true;
    };
  }, [selectedBranch, apiOutlets, session.token]);

  /* -------------------------------------------------------
     BRANCH MENU FOR NEW ORDER
  ------------------------------------------------------- */

  const currentMenu: MenuItem[] = useMemo(() => {
    return clientMenu.map((item: ClientMenuItemRecord) => {
      const branchPrice = item.outletPrices[0];
      const rawPrice = branchPrice?.price;

      const parsedPrice =
        rawPrice === null || rawPrice === undefined || rawPrice === ""
          ? null
          : Number(rawPrice);

      return {
        id: item.id,
        operationalMenuItemId: item.operationalMenuItemId,
        code: item.clientItemCode ?? "",
        name: item.name,
        category: item.category || "Uncategorized",
        price:
          parsedPrice !== null && Number.isFinite(parsedPrice)
            ? parsedPrice
            : null,
        gst: item.gstRate ?? "0",
        active: item.isActive ? "Y" : "N",
        isAvailable: branchPrice?.isAvailable ?? false,
        image: getFoodImage(item.name),
      };
    });
  }, [clientMenu]);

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

      const term = search.toLowerCase();

      const matchesSearch =
        item.name.toLowerCase().includes(term) ||
        item.code.toLowerCase().includes(term);

      return matchesCategory && matchesSearch;
    });
  }, [currentMenu, category, search]);

  /* -------------------------------------------------------
     BACKEND MENU SEARCH
  ------------------------------------------------------- */

  const filteredManagementMenu = useMemo(() => {
    const term = menuSearch.toLowerCase();

    return clientMenu.filter(
      (item) =>
        item.name.toLowerCase().includes(term) ||
        (item.clientItemCode ?? "").toLowerCase().includes(term) ||
        (item.category ?? "").toLowerCase().includes(term)
    );
  }, [clientMenu, menuSearch]);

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
    (order) => order.createdAt.slice(0, 10) === todayDate()
  );

  const todaySales = todayOrders.reduce(
    (total, order) =>
      order.status === "Cancelled" ? total : total + order.total,
    0
  );

  const pendingOrders = branchOrders.filter(
    (order) =>
      order.status === "Received" ||
      order.status === "Preparing" ||
      order.status === "Ready"
  );

  const activeMenuCount =
    selectedBranch === ALL_BRANCHES
      ? sourceMenuItems.filter((item: MenuItem) =>
          branches.some((branch) => {
            const branchItem = branchMenus[branch.id]?.[item.code];
            return branchItem?.active && branchItem.price !== null;
          })
        ).length
      : currentMenu.filter(
          (item) => isActive(item) && item.price !== null
        ).length;

  /* -------------------------------------------------------
     CART CALCULATIONS
  ------------------------------------------------------- */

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

  function addToCart(item: MenuItem) {
    if (selectedBranch === ALL_BRANCHES) {
      setNotice("Select an individual branch before creating an order.");
      return;
    }

    if (
      !isActive(item) ||
      item.price === null ||
      !item.isAvailable ||
      !item.operationalMenuItemId
    ) {
      setNotice("This item is unavailable for ordering in this branch.");
      return;
    }

    setCart((previous) => {
      const existing = previous.find(
        (line) => line.clientMenuItemId === item.id
      );

      if (existing) {
        return previous.map((line) =>
          line.clientMenuItemId === item.id
            ? { ...line, quantity: line.quantity + 1 }
            : line
        );
      }

      return [
        ...previous,
        {
          clientMenuItemId: item.id,
          operationalMenuItemId: item.operationalMenuItemId,
          code: item.code,
          name: item.name,
          price: item.price,
          gst: gstRate(item),
          quantity: 1,
        },
      ];
    });
  }

  function changeQuantity(clientMenuItemId: string, change: number) {
    setCart((previous) =>
      previous
        .map((item) =>
          item.clientMenuItemId === clientMenuItemId
            ? { ...item, quantity: item.quantity + change }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  }

  /* -------------------------------------------------------
     BRANCH SWITCHING
  ------------------------------------------------------- */

  function changeBranch(branchId: string) {
    if (
      session.staff.outletId &&
      !["OWNER", "ADMIN"].includes(
        String(session.staff.role).toUpperCase()
      )
    ) {
      const assignedOutlet = apiOutlets.find(
        (outlet) => outlet.id === session.staff.outletId
      );

      const assignedBranch = assignedOutlet
        ? BRANCH_ID_FROM_CODE[assignedOutlet.code.toUpperCase()]
        : undefined;

      if (assignedBranch && branchId !== assignedBranch) {
        setNotice("Your account is restricted to its assigned outlet.");
        return;
      }
    }

    setSelectedBranch(branchId);
    setCart([]);
    setCustomer("");
    setPhone("");
    setCustomerNameError("");
    setPhoneError("");
    setSearch("");
    setMenuSearch("");
    setCategory("All");
    setShowCheckout(false);

    setNotice(
      branchId === ALL_BRANCHES
        ? "Showing combined information for all branches."
        : `Switched to ${getBranchName(branchId)} branch.`
    );
  }

  /* -------------------------------------------------------
     SAVE CLIENT MENU PRICE
  ------------------------------------------------------- */

  async function saveClientMenuPrice(item: ClientMenuItemRecord) {
    if (!canEditClientMenu) {
      setNotice("You do not have permission to edit menu prices.");
      return;
    }

    if (!selectedOutlet) {
      setClientMenuError("Select a valid outlet first.");
      return;
    }

    const rawValue = menuPriceDrafts[item.id] ?? "";

    const newPrice =
      rawValue.trim() === "" ? null : Number(rawValue);

    if (
      newPrice !== null &&
      (!Number.isFinite(newPrice) || newPrice < 0)
    ) {
      setClientMenuError("Enter a valid non-negative price.");
      return;
    }

    const existingPriceValue = item.outletPrices[0]?.price;

    const existingPrice =
      existingPriceValue === null ||
      existingPriceValue === undefined
        ? null
        : Number(existingPriceValue);

    if (newPrice === existingPrice) return;

    try {
      setMenuSaving(item.id);
      setClientMenuError("");

      const response = await updateClientMenuItem(
        session.token,
        item.id,
        selectedOutlet.id,
        { price: newPrice }
      );

      setClientMenu((previous) =>
        previous.map((current) =>
          current.id === item.id
            ? {
                ...current,
                outletPrices: [response.data],
              }
            : current
        )
      );

      setMenuPriceDrafts((previous) => ({
        ...previous,
        [item.id]:
          response.data.price === null
            ? ""
            : String(response.data.price),
      }));

      setNotice(`Price updated for ${item.name}.`);
    } catch (error) {
      setClientMenuError(
        error instanceof Error
          ? error.message
          : "Unable to update price."
      );
    } finally {
      setMenuSaving(null);
    }
  }

  /* -------------------------------------------------------
     TOGGLE CLIENT MENU AVAILABILITY
  ------------------------------------------------------- */

  async function toggleClientMenuAvailability(
    item: ClientMenuItemRecord
  ) {
    if (!canEditClientMenu) {
      setNotice("You do not have permission to change availability.");
      return;
    }

    if (!selectedOutlet) {
      setClientMenuError("Select a valid outlet first.");
      return;
    }

    const currentAvailable =
      item.outletPrices[0]?.isAvailable ?? false;

    try {
      setMenuSaving(item.id);
      setClientMenuError("");

      const response = await updateClientMenuItem(
        session.token,
        item.id,
        selectedOutlet.id,
        { isAvailable: !currentAvailable }
      );

      setClientMenu((previous) =>
        previous.map((current) =>
          current.id === item.id
            ? {
                ...current,
                outletPrices: [response.data],
              }
            : current
        )
      );

      setNotice(
        `${item.name} is now ${
          response.data.isAvailable ? "available" : "unavailable"
        } at ${selectedOutlet.name}.`
      );
    } catch (error) {
      setClientMenuError(
        error instanceof Error
          ? error.message
          : "Unable to update availability."
      );
    } finally {
      setMenuSaving(null);
    }
  }

  /* -------------------------------------------------------
     PRINT FUNCTIONS
  ------------------------------------------------------- */

  function printReceipt(
    order: Order,
    type: "token" | "bill" | "kitchen"
  ) {
    setPrintOrder(order);
    setPrintType(type);

    setTimeout(() => {
      window.print();
    }, 300);
  }

  function printDayClose() {
    setPrintOrder(null);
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

  async function createOrder() {
    if (orderSubmitting) return;

    if (!validateCustomerDetails()) {
      setShowCheckout(false);
      return;
    }

    if (selectedBranch === ALL_BRANCHES) {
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

    setOrderSubmitting(true);
    setNotice("");

    try {
      const response: CreateOrderResponse = await createOrderApi(
        session.token,
        {
          outletId: selectedOutlet.id,
          items: cart.map((item) => ({
            clientMenuItemId: item.clientMenuItemId,
            quantity: item.quantity,
          })),
        }
      );

      if (!response.success || !response.data) {
        throw new Error(response.message || "Order creation failed.");
      }

      const now = new Date();

      const branchTodayOrders = orders.filter(
        (order) =>
          order.branchId === selectedBranch &&
          order.createdAt.slice(0, 10) === todayDate()
      );

      const newOrder: Order = {
        id: response.data.id,
        token: String(branchTodayOrders.length + 1).padStart(3, "0"),
        branchId: selectedBranch,
        branchName: getBranchName(selectedBranch),
        customer: customer.trim(),
        phone: phone.replace(/\D/g, ""),
        items: cart.map((item) => ({ ...item })),
        subtotal,
        gstAmount,
        total: Number(response.data.totalAmount),
        payment,
        status: "Received",
        channel,
        source: orderSource,
        createdAt: response.data.createdAt || now.toISOString(),
      };

      setOrders((previous) => [newOrder, ...previous]);
      setCart([]);
      setCustomer("");
      setPhone("");
      setCustomerNameError("");
      setPhoneError("");
      setShowCheckout(false);
      setNotice(`Order ${newOrder.id} created successfully.`);
      setPrintOrder(newOrder);
      setPrintType("token");

      setTimeout(() => window.print(), 500);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to create order.";

      setNotice(`Order was not created: ${message}`);
    } finally {
      setOrderSubmitting(false);
    }
  }
  /* -------------------------------------------------------
     ORDER STATUS
  ------------------------------------------------------- */

  function updateOrderStatus(id: string, status: string) {
    const allowedTransitions: Record<string, string[]> = {
      Received: ["Preparing", "Cancelled"],
      Preparing: ["Ready", "Cancelled"],
      Ready: ["Completed"],
      Completed: [],
      Cancelled: [],
    };

    const currentOrder = orders.find((order) => order.id === id);

    if (!currentOrder) return;

    if (!allowedTransitions[currentOrder.status]?.includes(status)) {
      setNotice(
        `Invalid status change: ${currentOrder.status} to ${status}.`
      );
      return;
    }

    setOrders((previous) =>
      previous.map((order) =>
        order.id === id ? { ...order, status } : order
      )
    );

    setNotice(`Order status updated to ${status}.`);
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
    {
      heading: "FESTIVAL MANAGEMENT",
      items: [{ name: "Pongal Bookings", icon: "🌾" }],
    },
    {
      heading: "MANAGEMENT",
      items: [
        { name: "Menu Management", icon: "☷" },
        { name: "Reports", icon: "▥" },
      ],
    },
  ];

  function navigate(nextPage: Page) {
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
        className={`status-pill ${status
          .toLowerCase()
          .replace(/\s+/g, "-")}`}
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
                ? "Combined performance across all six branches."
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
            icon="☷"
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
                        <td>{order.source || "Counter"}</td>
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
              <span className="quick-icon blue">☷</span>
              <span>
                <strong>Manage Menu</strong>
                <small>Update prices and availability</small>
              </span>
              <b>›</b>
            </button>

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

            <div className="info-banner">
              <span>ⓘ</span>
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
                    isActive(item) && item.price !== null && item.isAvailable && item.operationalMenuItemId !== null;

                  return (
                    <article
                      className="menu-card"
                      key={item.id}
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
                            <small>GST {item.gst}%</small>
                          </div>

                          <button
                            className="add-button"
                            disabled={!available}
                            onClick={() => addToCart(item)}
                          >
                            {available
                              ? getQuantity(item.id) > 0
                                ? `Added (${getQuantity(item.id)})`
                                : "+ Add"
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
              <p className="validation-error">{customerNameError}</p>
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
              <p className="validation-error">{phoneError}</p>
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
                        {money(item.price)} × {item.quantity}
                      </span>
                    </div>

                    <div className="quantity-control">
                      <button onClick={() => changeQuantity(item.clientMenuItemId, -1)}>
                        −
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

            <button
              className="primary-button checkout-button"
              disabled={cart.length === 0}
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
                ? "Orders from all six branches."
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
              <p>{branchOrders.length} total orders</p>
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
                      <td>{order.source || "Counter"}</td>
                      <td>{order.channel}</td>
                      <td>
                        {order.items.reduce(
                          (sum, item) => sum + item.quantity,
                          0
                        )}
                      </td>
                      <td>{dateLabel(order.createdAt)}</td>
                      <td>{order.payment}</td>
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
                          <button onClick={() => printReceipt(order, "kitchen")}>
                            Kitchen
                          </button>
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
    const kitchenOrders = branchOrders.filter(
      (order) =>
        order.status === "Received" ||
        order.status === "Preparing" ||
        order.status === "Ready"
    );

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
            LIVE ORDER VIEW
          </span>
        </div>

        <div className="kitchen-summary">
          <div>
            <strong>
              {kitchenOrders.filter((order) => order.status === "Received").length}
            </strong>
            <span>New Orders</span>
          </div>
          <div>
            <strong>
              {kitchenOrders.filter((order) => order.status === "Preparing").length}
            </strong>
            <span>Preparing</span>
          </div>
          <div>
            <strong>
              {kitchenOrders.filter((order) => order.status === "Ready").length}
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
                  {order.source || "Counter"} · {order.channel} ·{" "}
                  {order.branchName} · {dateLabel(order.createdAt)}
                </div>

                <div className="ticket-items">
                  {order.items.map((item, index) => (
                    <div key={`${item.code}-${index}`}>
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
                      onChange={(event) =>
                        updateOrderStatus(order.id, event.target.value)
                      }
                    >
                      <option value={order.status}>{order.status}</option>
                      {(
                        order.status === "Received"
                          ? ["Preparing", "Cancelled"]
                          : order.status === "Preparing"
                            ? ["Ready", "Cancelled"]
                            : order.status === "Ready"
                              ? ["Completed"]
                              : []
                      ).map((status) => (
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
     MENU MANAGEMENT - BACKEND CONNECTED
  ------------------------------------------------------- */

  function MenuManagementPage() {
    const outletName =
      selectedOutlet?.name ?? getBranchName(selectedBranch);

    return (
      <>
        <div className="page-heading">
          <div>
            <div className="eyebrow">MANAGEMENT</div>
            <h1>Menu Management</h1>
            <p>
              Manage backend menu prices and availability by outlet.
            </p>
          </div>

          <span className="order-page-tag">
            {selectedBranch === ALL_BRANCHES
              ? "All Branches"
              : `${outletName} Branch`}
          </span>
        </div>

        {selectedBranch === ALL_BRANCHES ? (
          <section className="panel">
            <EmptyState
              title="Select an individual branch"
              message="Choose a branch from the sidebar to load and manage its backend menu."
            />
          </section>
        ) : (
          <>
            <div className="info-banner">
              <span>ⓘ</span>
              <div>
                <strong>Backend-managed menu</strong>
                <p>
                  Menu prices and outlet-specific availability are loaded
                  from the backend. Changes are saved through the API.
                </p>
              </div>
            </div>

            {clientMenuError && (
              <div className="info-banner">
                <span>⚠</span>
                <div>
                  <strong>Menu API message</strong>
                  <p>{clientMenuError}</p>
                </div>
              </div>
            )}

            <section className="panel">
              <div className="menu-management-toolbar">
                <div className="search-box">
                  <span>⌕</span>
                  <input
                    placeholder="Search item name, code or category..."
                    value={menuSearch}
                    onChange={(event) => setMenuSearch(event.target.value)}
                  />
                </div>

                <span className="result-count">
                  {filteredManagementMenu.length} items
                </span>
              </div>

              {clientMenuLoading ? (
                <EmptyState
                  title="Loading menu"
                  message={`Fetching menu items for ${outletName}...`}
                />
              ) : clientMenuError && clientMenu.length === 0 ? (
                <EmptyState
                  title="Unable to load menu"
                  message={clientMenuError}
                />
              ) : filteredManagementMenu.length === 0 ? (
                <EmptyState
                  title="No menu items found"
                  message="Try a different search term or check whether menu data has been imported."
                />
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>ITEM CODE</th>
                        <th>ITEM NAME</th>
                        <th>CATEGORY</th>
                        <th>PRICE (₹)</th>
                        <th>GST</th>
                        <th>AVAILABILITY</th>
                        <th>UPDATE</th>
                      </tr>
                    </thead>

                    <tbody>
                      {filteredManagementMenu.map((item) => {
                        const outletPrice = item.outletPrices[0];
                        const available =
                          outletPrice?.isAvailable ?? false;
                        const saving = menuSaving === item.id;

                        return (
                          <tr key={item.id}>
                            <td>
                              {item.clientItemCode ||
                                `ROW-${item.sourceRow}`}
                            </td>

                            <td className="strong-cell">
                              {item.name}
                            </td>

                            <td>{item.category || "—"}</td>

                            <td>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={menuPriceDrafts[item.id] ?? ""}
                                aria-label={`Price for ${item.name}`}
                                disabled={!canEditClientMenu || saving}
                                onChange={(event) =>
                                  setMenuPriceDrafts((previous) => ({
                                    ...previous,
                                    [item.id]: event.target.value,
                                  }))
                                }
                                onBlur={() => {
                                  void saveClientMenuPrice(item);
                                }}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    event.currentTarget.blur();
                                  }
                                }}
                                style={{
                                  width: "95px",
                                  padding: "7px",
                                  border: "1px solid #e4e8ed",
                                  borderRadius: "5px",
                                }}
                              />
                            </td>

                            <td>
                              {item.gstRate
                                ? `${item.gstRate}%`
                                : "—"}
                            </td>

                            <td>
                              <StatusPill
                                status={
                                  available ? "Available" : "Unavailable"
                                }
                              />
                            </td>

                            <td>
                              <button
                                className={`availability-button ${
                                  available ? "turn-off" : "turn-on"
                                }`}
                                disabled={!canEditClientMenu || saving}
                                onClick={() => {
                                  void toggleClientMenuAvailability(item);
                                }}
                              >
                                {saving
                                  ? "Saving..."
                                  : available
                                    ? "Disable"
                                    : "Enable"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {!canEditClientMenu && (
                <p style={{ marginTop: "16px", color: "#777" }}>
                  Your account has read-only access to menu management.
                </p>
              )}
            </section>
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
      (order) => order.status === "Completed"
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
          .filter((order) => order.status !== "Cancelled")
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
                .filter((order) => order.status !== "Cancelled")
                .reduce((sum, order) => sum + order.total, 0)
            )}
            note="Excluding cancelled orders"
            icon="₹"
          />
          <StatCard
            label="Completed Sales"
            value={money(completedSales)}
            note="Completed orders only"
            icon="✓"
          />
          <StatCard
            label="Items Sold"
            value={String(totalItemsSold)}
            note="Total item quantities"
            icon="☷"
          />
        </div>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Branch Performance</h2>
              <p>Order and sales summary for all six branches</p>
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
                      <td>{order.source || "Counter"}</td>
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
      (item) => item.status !== "Cancelled"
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
      (item) => item.status === "Cancelled"
    );

    const cancelledAmount = cancelledOrders.reduce(
      (sum, item) => sum + item.total,
      0
    );

    const totalSales = cashSales + upiSales + cardSales;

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
              <strong>{todayDate()}</strong>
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

            <p className="receipt-thanks">End of Day Report</p>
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
                  Time:{" "}
                  {new Date(order.createdAt).toLocaleTimeString("en-IN")}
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
                    key={`${item.code}-${index}`}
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
                    key={`${item.code}-${index}`}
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
                <h2>GENERAL KITCHEN</h2>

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
                    key={`${item.code}-${index}`}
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

                <p>Spike ticket. Do not throw before day close.</p>
                <p>Print only when the kitchen screen is down.</p>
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
              onChange={(event) => changeBranch(event.target.value)}
              aria-label="Select branch"
              disabled={
                Boolean(session.staff.outletId) &&
                !["OWNER", "ADMIN"].includes(
                  String(session.staff.role).toUpperCase()
                )
              }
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
              {apiOutlets.length === 0 ? (
                <option value={selectedBranch}>
                  Loading branches...
                </option>
              ) : (
                <>
                  {(
                    !session.staff.outletId ||
                    ["OWNER", "ADMIN"].includes(
                      String(session.staff.role).toUpperCase()
                    )
                  ) && (
                    <option value={ALL_BRANCHES}>All Branches</option>
                  )}

                  {apiOutlets.map((outlet) => {
                    const branchId =
                      BRANCH_ID_FROM_CODE[outlet.code.toUpperCase()];

                    if (!branchId) return null;

                    if (
                      session.staff.outletId &&
                      !["OWNER", "ADMIN"].includes(
                        String(session.staff.role).toUpperCase()
                      ) &&
                      outlet.id !== session.staff.outletId
                    ) {
                      return null;
                    }

                    return (
                      <option key={outlet.id} value={branchId}>
                        {outlet.name}
                      </option>
                    );
                  })}
                </>
              )}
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
            <div className="profile-avatar">AP</div>
            <div className="profile-details">
              <strong>{session.staff.name || "User"}</strong>
              <span>{session.staff.role}</span>
            </div>
            <span className="profile-menu">•••</span>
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
            <div className="topbar-avatar">AP</div>
          </div>
        </header>

        <div className="page-content">
          {page === "Dashboard" && <DashboardPage />}
          {page === "New Order" && <NewOrderPage />}
          {page === "Orders" && <OrdersPage />}
          {page === "Kitchen Display" && <KitchenPage />}
          {page === "Menu Management" && <MenuManagementPage />}
          {page === "Reports" && <ReportsPage />}
          {page === "Pongal Bookings" && <Pongal />}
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
                    {item.name} × {item.quantity}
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
            </select>

            <div className="modal-info">
              <p>
                This order will be recorded under{" "}
                <strong>{getBranchName(selectedBranch)}</strong>.
              </p>
            </div>

            <button
              className="primary-button checkout-button"
              onClick={createOrder}
              disabled={orderSubmitting}
            >
              {orderSubmitting
                ? "Creating Order..."
                : `Confirm Order - ${money(grandTotal)}`}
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
            ×
          </button>
        </div>
      )}

      <Receipt />
    </div>
  );
}
