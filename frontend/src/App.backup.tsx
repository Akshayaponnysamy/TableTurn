
import { useEffect, useMemo, useState } from "react";
import { categories as sourceCategories, menuItems as sourceMenuItems } from "./menuData";
import "./App.css";

type MenuItem = (typeof sourceMenuItems)[number];

type CartLine = {
  id: string;
  item: MenuItem;
  quantity: number;
};

type SavedLine = {
  code: string;
  name: string;
  category: string;
  price: number;
  gstRate: number;
  quantity: number;
};

type Order = {
  id: string;
  createdAt: string;
  customer: string;
  payment: string;
  status: string;
  lines: SavedLine[];
  subtotal: number;
  gst: number;
  total: number;
};

const API_URL =
  import.meta.env.VITE_API_BASE_URL ||
  "https://tableturn-backend-staging.onrender.com";

const NO_IMAGE =
  "data:image/svg+xml;charset=UTF-8," +
  encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" width="700" height="450">
      <rect width="100%" height="100%" fill="#f1f3f5"/>
      <text x="50%" y="47%" text-anchor="middle" font-size="24" fill="#8b929b" font-family="Arial">Food image unavailable</text>
      <text x="50%" y="57%" text-anchor="middle" font-size="16" fill="#a0a6ad" font-family="Arial">TableTurn Menu</text>
    </svg>
  `);

function itemId(item: MenuItem) {
  return `${item.code}-${item.name}`;
}

function isActive(item: MenuItem) {
  return ["Y", "YES", "TRUE", "ACTIVE", "1"].includes(
    String(item.active ?? "").trim().toUpperCase()
  );
}

function gstRate(item: MenuItem) {
  const value = Number.parseFloat(String(item.gst ?? "").replace("%", ""));
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function money(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value);
}

function readOrders(): Order[] {
  try {
    return JSON.parse(localStorage.getItem("tableturn_demo_orders") || "[]");
  } catch {
    return [];
  }
}

function App() {
  const [page, setPage] = useState("Dashboard");
  const [menu, setMenu] = useState<MenuItem[]>(() =>
    sourceMenuItems.map((item) => ({ ...item }))
  );
  const [orders, setOrders] = useState<Order[]>(readOrders);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [category, setCategory] = useState("All Items");
  const [search, setSearch] = useState("");
  const [menuSearch, setMenuSearch] = useState("");
  const [customer, setCustomer] = useState("");
  const [payment, setPayment] = useState("Cash");
  const [backendStatus, setBackendStatus] = useState("Checking");
  const [notice, setNotice] = useState("");
  const [printOrder, setPrintOrder] = useState<Order | null>(null);
  const [printType, setPrintType] = useState<"bill" | "token">("bill");
  const [showCheckout, setShowCheckout] = useState(false);

  useEffect(() => {
    localStorage.setItem("tableturn_demo_orders", JSON.stringify(orders));
  }, [orders]);

  useEffect(() => {
    let mounted = true;

    fetch(`${API_URL}/api/v1/health`)
      .then((response) => {
        if (!response.ok) throw new Error("Backend unavailable");
        return response.json();
      })
      .then(() => {
        if (mounted) setBackendStatus("Online");
      })
      .catch(() => {
        if (mounted) setBackendStatus("Offline");
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const availableCategories = useMemo(() => {
    const values = Array.isArray(sourceCategories)
      ? sourceCategories.map(String)
      : [];
    return ["All Items", ...new Set(values.filter(Boolean))];
  }, []);

  const visibleMenu = useMemo(() => {
    return menu.filter((item) => {
      const matchesCategory =
        category === "All Items" || item.category === category;
      const term = search.toLowerCase().trim();
      const matchesSearch =
        !term ||
        item.name.toLowerCase().includes(term) ||
        item.code.toLowerCase().includes(term) ||
        item.category.toLowerCase().includes(term);

      return matchesCategory && matchesSearch && isActive(item);
    });
  }, [menu, category, search]);

  const activeMenuCount = menu.filter(isActive).length;

  const subtotal = cart.reduce(
    (sum, line) => sum + (line.item.price || 0) * line.quantity,
    0
  );

  const taxTotal = cart.reduce((sum, line) => {
    const base = (line.item.price || 0) * line.quantity;
    return sum + (base * gstRate(line.item)) / 100;
  }, 0);

  const grandTotal = subtotal + taxTotal;
  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);

  function addToCart(item: MenuItem) {
    if (item.price === null || item.price <= 0) {
      setNotice("This item has no valid T. Nagar price.");
      return;
    }

    const id = itemId(item);
    setCart((current) => {
      const existing = current.find((line) => line.id === id);
      if (existing) {
        return current.map((line) =>
          line.id === id ? { ...line, quantity: line.quantity + 1 } : line
        );
      }
      return [...current, { id, item, quantity: 1 }];
    });
  }

  function changeQuantity(id: string, amount: number) {
    setCart((current) =>
      current
        .map((line) =>
          line.id === id
            ? { ...line, quantity: line.quantity + amount }
            : line
        )
        .filter((line) => line.quantity > 0)
    );
  }

  function createOrder() {
    if (!cart.length) {
      setNotice("Add items to the order first.");
      return;
    }

    const now = new Date();
    const order: Order = {
      id: `TT-${now.getTime().toString().slice(-8)}`,
      createdAt: now.toISOString(),
      customer: customer.trim() || "Walk-in Customer",
      payment,
      status: "Received",
      lines: cart.map((line) => ({
        code: line.item.code,
        name: line.item.name,
        category: line.item.category,
        price: line.item.price || 0,
        gstRate: gstRate(line.item),
        quantity: line.quantity,
      })),
      subtotal,
      gst: taxTotal,
      total: grandTotal,
    };

    setOrders((current) => [order, ...current]);
    setCart([]);
    setCustomer("");
    setShowCheckout(false);
    setPage("Orders");
    setNotice(`Demo order ${order.id} created successfully.`);
  }

  function updateOrderStatus(id: string, status: string) {
    setOrders((current) =>
      current.map((order) =>
        order.id === id ? { ...order, status } : order
      )
    );
    setNotice("Order status updated.");
  }

  function toggleMenuItem(id: string) {
    setMenu((current) =>
      current.map((item) =>
        itemId(item) === id
          ? { ...item, active: isActive(item) ? "N" : "Y" }
          : item
      )
    );
    setNotice("Menu availability updated in this browser.");
  }

  function openPrint(order: Order, type: "bill" | "token") {
    setPrintOrder(order);
    setPrintType(type);
    window.setTimeout(() => window.print(), 200);
  }

  const today = new Date().toDateString();
  const todayOrders = orders.filter(
    (order) => new Date(order.createdAt).toDateString() === today
  );
  const todaySales = todayOrders.reduce((sum, order) => sum + order.total, 0);
  const pendingOrders = orders.filter(
    (order) => !["Completed", "Cancelled"].includes(order.status)
  );

  const navGroups = [
    {
      heading: "WORKSPACE",
      items: [
        { name: "Dashboard", icon: "▦" },
        { name: "New Order", icon: "＋" },
        { name: "Orders", icon: "▤" },
        { name: "Kitchen Display", icon: "♨" },
      ],
    },
    {
      heading: "MANAGEMENT",
      items: [
        { name: "Menu Management", icon: "☷" },
        { name: "Reports", icon: "▥" },
      ],
    },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">T</div>
          <div>
            <div className="brand-name">TableTurn</div>
            <div className="brand-caption">RESTAURANT OPERATIONS</div>
          </div>
        </div>

        <div className="outlet-card">
          <div className="outlet-avatar">A</div>
          <div className="outlet-info">
            <strong>Current Outlet</strong>
            <span>T. Nagar · Chennai</span>
          </div>
          <span className="outlet-chevron">⌄</span>
        </div>

        {navGroups.map((group) => (
          <div className="nav-group" key={group.heading}>
            <div className="nav-heading">{group.heading}</div>
            {group.items.map((item) => (
              <button
                key={item.name}
                className={`nav-link ${page === item.name ? "selected" : ""}`}
                onClick={() => setPage(item.name)}
              >
                <span className="nav-icon">{item.icon}</span>
                <span>{item.name}</span>
                {item.name === "Orders" && pendingOrders.length > 0 && (
                  <span className="nav-count">{pendingOrders.length}</span>
                )}
              </button>
            ))}
          </div>
        ))}

        <div className="sidebar-bottom">
          <div className="connection-card">
            <span className={`connection-dot ${backendStatus === "Online" ? "online" : ""}`} />
            <div>
              <strong>Backend {backendStatus}</strong>
              <span>Health check only</span>
            </div>
          </div>
          <div className="profile-row">
            <div className="profile-avatar">AP</div>
            <div className="profile-details">
              <strong>Team Member</strong>
              <span>Frontend Workspace</span>
            </div>
            <span className="profile-menu">•••</span>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>Workspace</span>
            <span className="crumb-separator">/</span>
            <strong>{page}</strong>
          </div>
          <div className="topbar-right">
            <span className="demo-label">DEMO MODE</span>
            <div className="topbar-date">
              {new Date().toLocaleDateString("en-IN", {
                day: "2-digit",
                month: "short",
                year: "numeric",
              })}
            </div>
            <div className="topbar-avatar">AP</div>
          </div>
        </header>

        <div className="page-content">
          {page === "Dashboard" && (
            <section>
              <div className="page-heading">
                <div>
                  <div className="eyebrow">OVERVIEW</div>
                  <h1>Dashboard</h1>
                  <p>Monitor your restaurant operations at a glance.</p>
                </div>
                <button className="primary-button" onClick={() => setPage("New Order")}>
                  ＋ Create New Order
                </button>
              </div>

              <div className="stats-grid">
                <StatCard label="Today's Orders" value={String(todayOrders.length)} note="Orders created in this browser today" icon="▤" />
                <StatCard label="Today's Sales" value={money(todaySales)} note="Includes calculated GST" icon="₹" />
                <StatCard label="Pending Orders" value={String(pendingOrders.length)} note="Awaiting completion" icon="◷" />
                <StatCard label="Active Menu Items" value={String(activeMenuCount)} note={`Out of ${menu.length} menu records`} icon="☷" />
              </div>

              <div className="dashboard-grid">
                <div className="panel">
                  <div className="panel-heading">
                    <div><h2>Recent Orders</h2><p>Latest orders created in this demo</p></div>
                    <button className="text-button" onClick={() => setPage("Orders")}>View all →</button>
                  </div>
                  {orders.length === 0 ? (
                    <EmptyState title="No orders yet" message="Create your first order to see activity here." />
                  ) : (
                    <div className="table-scroll">
                      <table>
                        <thead><tr><th>ORDER ID</th><th>CUSTOMER</th><th>TIME</th><th>STATUS</th><th className="right">TOTAL</th></tr></thead>
                        <tbody>
                          {orders.slice(0, 6).map((order) => (
                            <tr key={order.id}>
                              <td className="strong-cell">{order.id}</td>
                              <td>{order.customer}</td>
                              <td>{new Date(order.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</td>
                              <td><StatusPill status={order.status} /></td>
                              <td className="right strong-cell">{money(order.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="panel quick-panel">
                  <div className="panel-heading"><div><h2>Quick Actions</h2><p>Common operations</p></div></div>
                  <button className="quick-action" onClick={() => setPage("New Order")}><span className="quick-icon red">＋</span><span><strong>Create new order</strong><small>Start a customer order</small></span><b>→</b></button>
                  <button className="quick-action" onClick={() => setPage("Kitchen Display")}><span className="quick-icon orange">♨</span><span><strong>Kitchen display</strong><small>Track preparation status</small></span><b>→</b></button>
                  <button className="quick-action" onClick={() => setPage("Menu Management")}><span className="quick-icon blue">☷</span><span><strong>Manage menu</strong><small>Review item availability</small></span><b>→</b></button>
                </div>
              </div>

              <div className="info-banner"><span>ⓘ</span><div><strong>Frontend demo workspace</strong><p>Dashboard figures are calculated from orders created in this browser. They are not live restaurant sales data.</p></div></div>
            </section>
          )}

          {page === "New Order" && (
            <section>
              <div className="page-heading">
                <div><div className="eyebrow">ORDER MANAGEMENT</div><h1>Create New Order</h1><p>Select menu items and prepare the customer bill.</p></div>
                <div className="order-page-tag">T. Nagar Outlet</div>
              </div>

              <div className="order-layout">
                <div className="menu-section">
                  <div className="menu-toolbar">
                    <div className="search-box">
                      <span>⌕</span>
                      <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search menu items..." />
                      {search && <button onClick={() => setSearch("")}>×</button>}
                    </div>
                    <span className="result-count">{visibleMenu.length} items</span>
                  </div>

                  <div className="category-strip">
                    {availableCategories.map((value) => (
                      <button key={value} className={`category-chip ${category === value ? "active" : ""}`} onClick={() => setCategory(value)}>{value}</button>
                    ))}
                  </div>

                  <div className="menu-grid">
                    {visibleMenu.map((item) => (
                      <article className="menu-card" key={itemId(item)}>
                        <div className="menu-image-wrap">
                          <img
                            src={item.image || NO_IMAGE}
                            alt={item.name}
                            loading="lazy"
                            onError={(event) => {
                              event.currentTarget.onerror = null;
                              event.currentTarget.src = NO_IMAGE;
                            }}
                          />
                          <span className="veg-indicator"><i /> VEG</span>
                        </div>
                        <div className="menu-card-body">
                          <div className="menu-category">{item.category}</div>
                          <h3>{item.name}</h3>
                          <div className="menu-card-bottom">
                            <div>
                              <strong>{item.price !== null ? money(item.price) : "Price unavailable"}</strong>
                              <small>GST {gstRate(item)}% extra</small>
                            </div>
                            <button className="add-button" disabled={item.price === null || item.price <= 0} onClick={() => addToCart(item)}>＋ Add</button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>

                  {visibleMenu.length === 0 && <EmptyState title="No menu items found" message="Try another category or search term." />}
                </div>

                <aside className="cart-panel">
                  <div className="cart-heading"><div><h2>Current Order</h2><p>{cartCount} items in order</p></div><span className="cart-icon">▤</span></div>
                  <label className="field-label" htmlFor="customer-name">CUSTOMER NAME</label>
                  <input id="customer-name" className="form-input" value={customer} onChange={(event) => setCustomer(event.target.value)} placeholder="Walk-in customer" />

                  <div className="cart-items">
                    {cart.length === 0 ? (
                      <div className="empty-cart"><div>▤</div><strong>Your order is empty</strong><span>Select menu items to get started.</span></div>
                    ) : (
                      cart.map((line) => (
                        <div className="cart-line" key={line.id}>
                          <div className="cart-line-info"><strong>{line.item.name}</strong><span>{money(line.item.price || 0)} · GST {gstRate(line.item)}%</span></div>
                          <div className="quantity-control"><button onClick={() => changeQuantity(line.id, -1)}>−</button><span>{line.quantity}</span><button onClick={() => changeQuantity(line.id, 1)}>＋</button></div>
                          <strong className="line-total">{money((line.item.price || 0) * line.quantity)}</strong>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="cart-summary">
                    <div><span>Subtotal</span><strong>{money(subtotal)}</strong></div>
                    <div><span>GST (exclusive)</span><strong>{money(taxTotal)}</strong></div>
                    <div className="grand-total"><span>Total payable</span><strong>{money(grandTotal)}</strong></div>
                  </div>
                  <button className="primary-button checkout-button" disabled={!cart.length} onClick={() => setShowCheckout(true)}>Proceed to Checkout →</button>
                  <p className="cart-disclaimer">Demo billing · No online payment is processed.</p>
                </aside>
              </div>
            </section>
          )}

          {page === "Orders" && (
            <section>
              <div className="page-heading"><div><div className="eyebrow">ORDER MANAGEMENT</div><h1>Orders</h1><p>Review orders and update their progress.</p></div><button className="primary-button" onClick={() => setPage("New Order")}>＋ New Order</button></div>
              <div className="stats-grid compact-stats">
                <StatCard label="Total Orders" value={String(orders.length)} note="Browser demo orders" icon="▤" />
                <StatCard label="Received" value={String(orders.filter((o) => o.status === "Received").length)} note="New orders" icon="◷" />
                <StatCard label="Preparing" value={String(orders.filter((o) => o.status === "Preparing").length)} note="In kitchen" icon="♨" />
                <StatCard label="Completed" value={String(orders.filter((o) => o.status === "Completed").length)} note="Finished orders" icon="✓" />
              </div>
              <div className="panel">
                <div className="panel-heading"><div><h2>All Orders</h2><p>Most recent orders appear first.</p></div></div>
                {orders.length === 0 ? <EmptyState title="No orders available" message="Create a new order to see it listed here." /> : (
                  <div className="table-scroll">
                    <table>
                      <thead><tr><th>ORDER</th><th>CUSTOMER</th><th>ITEMS</th><th>PAYMENT</th><th>STATUS</th><th>TOTAL</th><th>ACTIONS</th></tr></thead>
                      <tbody>
                        {orders.map((order) => (
                          <tr key={order.id}>
                            <td><strong>{order.id}</strong><small className="table-sub">{new Date(order.createdAt).toLocaleString("en-IN")}</small></td>
                            <td>{order.customer}</td>
                            <td>{order.lines.reduce((sum, line) => sum + line.quantity, 0)}</td>
                            <td>{order.payment}</td>
                            <td><StatusPill status={order.status} /></td>
                            <td className="strong-cell">{money(order.total)}</td>
                            <td><div className="table-actions">
                              <button onClick={() => openPrint(order, "bill")} title="Print bill">Bill</button>
                              <button onClick={() => openPrint(order, "token")} title="Print kitchen slip">Slip</button>
                              <select aria-label={`Update status for ${order.id}`} value={order.status} onChange={(event) => updateOrderStatus(order.id, event.target.value)}>
                                {["Received", "Preparing", "Ready", "Completed", "Cancelled"].map((status) => <option key={status}>{status}</option>)}
                              </select>
                            </div></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}

          {page === "Kitchen Display" && (
            <section>
              <div className="page-heading"><div><div className="eyebrow">KITCHEN OPERATIONS</div><h1>Kitchen Display</h1><p>Track incoming orders and preparation progress.</p></div><span className="live-indicator"><i /> LOCAL DEMO VIEW</span></div>
              <div className="kitchen-summary">
                <div><strong>{pendingOrders.length}</strong><span>Active tickets</span></div>
                <div><strong>{orders.filter((o) => o.status === "Preparing").length}</strong><span>Preparing</span></div>
                <div><strong>{orders.filter((o) => o.status === "Ready").length}</strong><span>Ready to serve</span></div>
              </div>
              {pendingOrders.length === 0 ? <EmptyState title="Kitchen is clear" message="New orders will appear here when created." /> : (
                <div className="kitchen-grid">
                  {pendingOrders.map((order) => (
                    <article className="kitchen-ticket" key={order.id}>
                      <div className="ticket-top"><div><span className="ticket-label">ORDER TICKET</span><h2>{order.id}</h2></div><StatusPill status={order.status} /></div>
                      <div className="ticket-customer">{order.customer}</div>
                      <div className="ticket-time">{new Date(order.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</div>
                      <div className="ticket-items">
                        {order.lines.map((line, index) => <div key={`${line.code}-${index}`}><strong>{line.quantity} ×</strong><span>{line.name}</span></div>)}
                      </div>
                      <div className="ticket-footer"><strong>{money(order.total)}</strong><select value={order.status} onChange={(event) => updateOrderStatus(order.id, event.target.value)}>{["Received", "Preparing", "Ready", "Completed", "Cancelled"].map((status) => <option key={status}>{status}</option>)}</select></div>
                    </article>
                  ))}
                </div>
              )}
              <div className="info-banner"><span>ⓘ</span><div><strong>Local kitchen display</strong><p>These tickets are based on demo orders in this browser. Real-time kitchen synchronization requires backend order APIs.</p></div></div>
            </section>
          )}

          {page === "Menu Management" && (
            <section>
              <div className="page-heading"><div><div className="eyebrow">CATALOGUE</div><h1>Menu Management</h1><p>Review item details, GST rates and availability.</p></div><span className="order-page-tag">{activeMenuCount} active items</span></div>
              <div className="panel">
                <div className="menu-management-toolbar">
                  <div className="search-box"><span>⌕</span><input value={menuSearch} onChange={(event) => setMenuSearch(event.target.value)} placeholder="Search by item name or code..." /></div>
                  <span className="result-count">{menu.length} menu records</span>
                </div>
                <div className="table-scroll">
                  <table>
                    <thead><tr><th>ITEM</th><th>CODE</th><th>CATEGORY</th><th>PRICE</th><th>GST</th><th>AVAILABILITY</th><th>CONTROL</th></tr></thead>
                    <tbody>
                      {menu.filter((item) => {
                        const term = menuSearch.toLowerCase();
                        return item.name.toLowerCase().includes(term) || item.code.toLowerCase().includes(term);
                      }).map((item) => (
                        <tr key={itemId(item)}>
                          <td><strong>{item.name}</strong></td><td>{item.code}</td><td>{item.category}</td>
                          <td>{item.price !== null ? money(item.price) : "Not set"}</td><td>{gstRate(item)}%</td>
                          <td><StatusPill status={isActive(item) ? "Active" : "Inactive"} /></td>
                          <td><button className={`availability-button ${isActive(item) ? "turn-off" : "turn-on"}`} onClick={() => toggleMenuItem(itemId(item))}>{isActive(item) ? "Disable" : "Enable"}</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="info-banner"><span>ⓘ</span><div><strong>Menu changes are local</strong><p>Availability changes remain in this browser session. Persistent menu updates require the backend menu API.</p></div></div>
            </section>
          )}

          {page === "Reports" && (
            <section>
              <div className="page-heading"><div><div className="eyebrow">BUSINESS INSIGHTS</div><h1>Reports</h1><p>Summary of demo orders created in this browser.</p></div><span className="order-page-tag">All demo orders</span></div>
              <div className="stats-grid">
                <StatCard label="Gross Order Value" value={money(orders.reduce((s, o) => s + o.total, 0))} note="Including GST" icon="₹" />
                <StatCard label="Subtotal" value={money(orders.reduce((s, o) => s + o.subtotal, 0))} note="Before GST" icon="▤" />
                <StatCard label="GST Collected (Calculated)" value={money(orders.reduce((s, o) => s + o.gst, 0))} note="Based on menu GST rates" icon="%" />
                <StatCard label="Average Order Value" value={money(orders.length ? orders.reduce((s, o) => s + o.total, 0) / orders.length : 0)} note="Across demo orders" icon="↗" />
              </div>
              <div className="panel">
                <div className="panel-heading"><div><h2>Order Summary</h2><p>Order totals and GST breakdown.</p></div></div>
                {orders.length === 0 ? <EmptyState title="No report data yet" message="Create orders to generate a report." /> : (
                  <div className="table-scroll">
                    <table>
                      <thead><tr><th>ORDER ID</th><th>DATE</th><th>SUBTOTAL</th><th>GST</th><th>TOTAL</th><th>STATUS</th></tr></thead>
                      <tbody>
                        {orders.map((order) => <tr key={order.id}><td><strong>{order.id}</strong></td><td>{new Date(order.createdAt).toLocaleDateString("en-IN")}</td><td>{money(order.subtotal)}</td><td>{money(order.gst)}</td><td><strong>{money(order.total)}</strong></td><td><StatusPill status={order.status} /></td></tr>)}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              <div className="info-banner"><span>ⓘ</span><div><strong>Report data scope</strong><p>This is not a live accounting or GST filing report. Verify tax configuration and invoice details with the client before production use.</p></div></div>
            </section>
          )}
        </div>
      </main>

      {notice && <div className="toast-message">{notice}</div>}

      {showCheckout && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowCheckout(false);
        }}>
          <div className="checkout-modal">
            <div className="modal-heading"><div><div className="eyebrow">ORDER CONFIRMATION</div><h2>Review & Place Order</h2></div><button className="close-button" onClick={() => setShowCheckout(false)}>×</button></div>
            <label className="field-label" htmlFor="payment-method">PAYMENT METHOD</label>
            <select id="payment-method" className="form-input" value={payment} onChange={(event) => setPayment(event.target.value)}>
              <option>Cash</option><option>UPI</option><option>Card</option><option>Other</option>
            </select>
            <div className="checkout-lines">{cart.map((line) => <div key={line.id}><span>{line.quantity} × {line.item.name}</span><strong>{money((line.item.price || 0) * line.quantity)}</strong></div>)}</div>
            <div className="cart-summary modal-summary">
              <div><span>Subtotal</span><strong>{money(subtotal)}</strong></div>
              <div><span>GST</span><strong>{money(taxTotal)}</strong></div>
              <div className="grand-total"><span>Total payable</span><strong>{money(grandTotal)}</strong></div>
            </div>
            <div className="info-banner modal-info"><span>ⓘ</span><div><strong>Demo order</strong><p>No payment will be collected and no server order will be created.</p></div></div>
            <button className="primary-button checkout-button" onClick={createOrder}>Confirm Demo Order · {money(grandTotal)}</button>
          </div>
        </div>
      )}

      {printOrder && (
        <div className="print-sheet">
          {printType === "token" ? (
            <div className="receipt token-receipt">
              <h2>TABLETURN</h2><p>SHREE ANNAPOORNA FOODS</p><p>T. Nagar · Chennai</p><hr />
              <h1>KITCHEN TOKEN</h1><h2>{printOrder.id}</h2>
              <p>{new Date(printOrder.createdAt).toLocaleString("en-IN")}</p><p>Customer: {printOrder.customer}</p><hr />
              {printOrder.lines.map((line, index) => <div className="receipt-line" key={index}><strong>{line.quantity} ×</strong><span>{line.name}</span></div>)}
              <hr /><p>Thank you</p>
            </div>
          ) : (
            <div className="receipt bill-receipt">
              <h2>SHREE ANNAPOORNA FOODS PVT. LTD.</h2><p>ANNAPOORNA TIFFIN & MEALS</p>
              <p>42, Usman Road, T. Nagar, Chennai 600017</p><p>GSTIN: 33XXXXX0000X1ZX</p><hr />
              <h3>ORDER BILL · DEMO</h3><p>Order: {printOrder.id}</p>
              <p>Date: {new Date(printOrder.createdAt).toLocaleString("en-IN")}</p><p>Customer: {printOrder.customer}</p><hr />
              <div className="receipt-table">
                <div className="receipt-table-head"><span>Item</span><span>Qty</span><span>Amount</span></div>
                {printOrder.lines.map((line, index) => <div className="receipt-table-row" key={index}><span>{line.name}<small>GST {line.gstRate}%</small></span><span>{line.quantity}</span><span>{money(line.price * line.quantity)}</span></div>)}
              </div>
              <hr />
              <div className="receipt-total"><span>Subtotal</span><strong>{money(printOrder.subtotal)}</strong></div>
              <div className="receipt-total"><span>GST</span><strong>{money(printOrder.gst)}</strong></div>
              <div className="receipt-total receipt-grand"><span>Total</span><strong>{money(printOrder.total)}</strong></div>
              <p>Payment method: {printOrder.payment}</p><p className="receipt-thanks">Thank you for dining with us!</p>
              <small>Demo bill · Not a valid tax invoice</small>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, note, icon }: { label: string; value: string; note: string; icon: string }) {
  return (
    <div className="stat-card">
      <div className="stat-top"><span>{label}</span><span className="stat-icon">{icon}</span></div>
      <strong className="stat-value">{value}</strong>
      <span className="stat-note">{note}</span>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const className = status.toLowerCase().replace(/\s+/g, "-");
  return <span className={`status-pill ${className}`}>{status}</span>;
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon">▤</div>
      <strong>{title}</strong>
      <p>{message}</p>
    </div>
  );
}

export default App;
