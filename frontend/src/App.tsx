import { useEffect, useState } from "react";
import { checkBackendHealth } from "./services/api";
import "./App.css";

const pages = ["Dashboard", "New Order", "Orders", "Kitchen Display", "Menu Management", "Reports"];
const channels = ["Counter", "Captain", "Table QR", "Order Desk"];
const categories = ["All", "Biryani", "Dosa", "Pizza", "Burger", "Drinks"];

// Sample menu: replace with your API data.
// To use a real photo, put it in /public and set photo: "/biryani.jpg"
type Dish = { name: string; category: string; price: number; photo?: string };
const dishes: Dish[] = [
  { name: "Chicken Biryani", category: "Biryani", price: 220 },
  { name: "Veg Biryani", category: "Biryani", price: 170 },
  { name: "Masala Dosa", category: "Dosa", price: 90 },
  { name: "Paneer Pizza", category: "Pizza", price: 260 },
  { name: "Classic Burger", category: "Burger", price: 150 },
  { name: "Cold Coffee", category: "Drinks", price: 110 },
];

function App() {
    const [backendStatus, setBackendStatus] = useState("Checking...");

  useEffect(() => {
    checkBackendHealth()
      .then(() => setBackendStatus("Connected"))
      .catch(() => setBackendStatus("Disconnected"));
  }, []);
  const [activePage, setActivePage] = useState("Dashboard");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [channel, setChannel] = useState("Counter");
  const [placed, setPlaced] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});

  const change = (name: string, step: number) =>
    setCart((old) => ({ ...old, [name]: Math.max(0, (old[name] || 0) + step) }));

  const count = dishes.reduce((sum, d) => sum + (cart[d.name] || 0), 0);
  const total = dishes.reduce((sum, d) => sum + d.price * (cart[d.name] || 0), 0);
  const shown = dishes.filter(
    (d) =>
      (category === "All" || d.category === category) &&
      d.name.toLowerCase().includes(search.toLowerCase())
  );
  const ordering = activePage === "Dashboard" || activePage === "New Order";

  return (
    <div className="site">
      <header>
        <div className="top">
          <strong className="logo">TableTurn</strong>
          <span className="backend-status">
  Backend: {backendStatus}
</span>
          <input
            type="search"
            aria-label="Search dishes"
            placeholder="Search for biryani, dosa, pizza"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              if (!ordering) setActivePage("New Order");
            }}
          />
          <button className="red" onClick={() => setActivePage("New Order")}>New order</button>
        </div>
        <nav>
          {pages.map((page) => (
            <button
              key={page}
              aria-current={activePage === page ? "page" : undefined}
              onClick={() => setActivePage(page)}
            >
              {page}
            </button>
          ))}
        </nav>
      </header>

      <div className={ordering ? "layout" : "layout wide"}>
      <main>
        {activePage === "Dashboard" && (
          <>
            <section className="banner">
              <div>
                <h1>Today at your restaurant</h1>
                <p>Pick dishes below to start an order.</p>
              </div>
            </section>
            <div className="stats">
              {["Total orders", "Revenue", "Active orders", "Kitchen queue"].map((title) => (
                <div key={title}>{title}<b>—</b></div>
              ))}
            </div>
          </>
        )}

        {activePage === "New Order" && (
          <div className="chips">
            {channels.map((name) => (
              <button key={name} aria-pressed={channel === name} onClick={() => setChannel(name)}>
                {name}
              </button>
            ))}
          </div>
        )}

        {ordering ? (
          <>
            <h2>What’s on the order?</h2>
            <div className="categories">
              {categories.map((name) => (
                <button key={name} aria-pressed={category === name} onClick={() => setCategory(name)}>
                  {name}
                </button>
              ))}
            </div>

            <h2>Popular dishes (sample menu)</h2>
            <div className="dishes">
              {shown.map((d) => (
                <article key={d.name}>
                  <div className="photo">
                    {d.photo ? <img src={d.photo} alt={d.name} /> : <span aria-hidden="true">{d.name[0]}</span>}
                    {cart[d.name] ? (
                      <div className="qty">
                        <button aria-label={`Remove ${d.name}`} onClick={() => change(d.name, -1)}>−</button>
                        {cart[d.name]}
                        <button aria-label={`Add ${d.name}`} onClick={() => change(d.name, 1)}>+</button>
                      </div>
                    ) : (
                      <button className="add" onClick={() => change(d.name, 1)}>Add</button>
                    )}
                  </div>
                  <h3>{d.name}</h3>
                  <p>₹{d.price} · {d.category}</p>
                </article>
              ))}
            </div>
            {shown.length === 0 && <p>No dishes match your search.</p>}
          </>
        ) : (
          <div className="soon">
            <h2>{activePage}</h2>
            <p>This module is still being developed.</p>
          </div>
        )}
      </main>

      {ordering && (
        <aside className="order">
          <h2>Current order</h2>
          <p>{channel}</p>
          {dishes.filter((d) => cart[d.name]).map((d) => (
            <div className="line" key={d.name}>
              <span>{d.name}</span>
              <div>
                <button aria-label={`Remove ${d.name}`} onClick={() => change(d.name, -1)}>−</button>
                {cart[d.name]}
                <button aria-label={`Add ${d.name}`} onClick={() => change(d.name, 1)}>+</button>
              </div>
              <b>₹{d.price * cart[d.name]}</b>
            </div>
          ))}
          {count === 0 && <p>{placed || "No items added yet."}</p>}
          <div className="line total"><span>Total</span><b>₹{total}</b></div>
          <button
            className="red"
            onClick={() => {
              setPlaced(count ? `Demo order for ₹${total} noted. It was not sent to the kitchen.` : "Add a dish first.");
              setCart({});
            }}
          >
            Place order
          </button>
        </aside>
      )}
      </div>
      <footer>TableTurn Restaurant Operations, Release 1.0</footer>
    </div>
  );
}

export default App;