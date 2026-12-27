import { useEffect, useState } from "react";
import { getClientMenu, updateClientMenuItem, type ClientMenuItem } from "./services/api";

type Props = { token: string; outletId: string; canEdit: boolean };

/** The client's own menu list, with a price and availability per outlet. */
export default function ClientMenu({ token, outletId, canEdit }: Props) {
  const [items, setItems] = useState<ClientMenuItem[] | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState("");

  useEffect(() => {
    let active = true;
    getClientMenu(token, outletId)
      .then((list) => active && setItems(list))
      .catch((error) => active && setMessage(error.message));
    return () => {
      active = false;
    };
  }, [token, outletId]);

  async function save(item: ClientMenuItem, changes: { price?: number | null; isAvailable?: boolean }) {
    setSaving(item.id);
    setMessage("");
    try {
      const saved = await updateClientMenuItem(token, item.id, outletId, changes);
      setItems((list) =>
        (list ?? []).map((row) => (row.id === item.id ? { ...row, outletPrices: [saved] } : row))
      );
      setMessage(`${item.name} updated.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to save.");
    } finally {
      setSaving("");
    }
  }

  function savePrice(item: ClientMenuItem, raw: string) {
    const price = raw.trim() === "" ? null : Number(raw);
    const current = item.outletPrices[0]?.price;
    const previous = current === null || current === undefined ? null : Number(current);
    if (price === previous) return;
    if (price !== null && (!Number.isFinite(price) || price < 0)) {
      setMessage("Enter a price of zero or more.");
      return;
    }
    void save(item, { price });
  }

  const term = search.toLowerCase();
  const shown = (items ?? []).filter((item) =>
    `${item.name} ${item.clientItemCode ?? ""} ${item.category ?? ""}`.toLowerCase().includes(term)
  );

  return (
    <section className="panel" style={{ marginTop: "16px" }}>
      <div className="panel-heading">
        <div>
          <h2>Client Menu List</h2>
          <p>Reference prices per outlet. Orders are billed from the menu above.</p>
        </div>
      </div>

      <div className="menu-management-toolbar">
        <div className="search-box">
          <span>⌕</span>
          <input
            placeholder="Search client menu..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <span className="result-count">{shown.length} items</span>
      </div>

      {message && <p role="status" style={{ padding: "0 20px" }}>{message}</p>}

      {items && items.length === 0 ? (
        <p style={{ padding: "0 20px 16px" }}>No client menu data has been loaded yet.</p>
      ) : (
        <div className="table-scroll" style={{ maxHeight: "420px", overflow: "auto" }}>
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
              {shown.map((item) => {
                const outlet = item.outletPrices[0];
                const available = outlet?.isAvailable ?? false;
                return (
                  <tr key={item.id}>
                    <td>{item.clientItemCode || `ROW-${item.sourceRow}`}</td>
                    <td className="strong-cell">{item.name}</td>
                    <td>{item.category || "—"}</td>
                    <td>
                      <input
                        key={String(outlet?.price ?? "")}
                        type="number"
                        min="0"
                        step="0.01"
                        aria-label={`Client price for ${item.name}`}
                        defaultValue={outlet?.price ?? ""}
                        disabled={!canEdit || saving === item.id}
                        onBlur={(event) => savePrice(item, event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.currentTarget.blur();
                        }}
                        style={{ width: "95px", padding: "7px", border: "1px solid #e4e8ed", borderRadius: "5px" }}
                      />
                    </td>
                    <td>{item.gstRate ? `${item.gstRate.replace("%", "")}%` : "—"}</td>
                    <td>{available ? "Available" : "Unavailable"}</td>
                    <td>
                      <button
                        className={`availability-button ${available ? "turn-off" : "turn-on"}`}
                        disabled={!canEdit || saving === item.id}
                        onClick={() => void save(item, { isAvailable: !available })}
                      >
                        {available ? "Disable" : "Enable"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
