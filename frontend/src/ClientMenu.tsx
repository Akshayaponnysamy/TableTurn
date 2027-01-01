import { useEffect, useState } from "react";
import {
  assignMenuToOutlet,
  getClientMenu,
  updateClientMenuItem,
  updateInventory,
  type ApiInventory,
  type ClientMenuItem,
} from "./services/api";

type Props = {
  token: string;
  outletId: string;
  canEdit: boolean;
  inventory: ApiInventory[];
  onInventoryChanged: () => void;
  onClientMenuChanged: () => void;
};

type StockDraft = {
  stockCount: string;
  dailyLimit: string;
};

/** Client menu prices and operational inventory for one outlet. */
export default function ClientMenu({
  token,
  outletId,
  canEdit,
  inventory,
  onInventoryChanged,
  onClientMenuChanged,
}: Props) {
  const [items, setItems] = useState<ClientMenuItem[] | null>(null);
  const [stockDrafts, setStockDrafts] = useState<Record<string, StockDraft>>({});
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState("");

  useEffect(() => {
    let active = true;

    getClientMenu(token, outletId)
      .then((menu) => {
        if (!active) return;
        setItems(menu);
      })
      .catch((error: unknown) => {
        if (active) {
          setMessage(error instanceof Error ? error.message : "Unable to load menu and inventory.");
        }
      });

    return () => {
      active = false;
    };
  }, [token, outletId]);
  useEffect(() => {
    setStockDrafts((previous) => {
      const drafts = { ...previous };
      inventory.forEach((row) => {
        drafts[row.id] = {
          stockCount: String(row.stockCount),
          dailyLimit: row.dailyLimit === null ? "" : String(row.dailyLimit),
        };
      });
      return drafts;
    });
  }, [inventory]);

  async function save(item: ClientMenuItem, changes: { price?: number | null; isAvailable?: boolean }) {
    setSaving(item.id);
    setMessage("");

    try {
      const saved = await updateClientMenuItem(token, item.id, outletId, changes);
      setItems((list) =>
        (list ?? []).map((row) => (row.id === item.id ? { ...row, outletPrices: [saved] } : row))
      );
        onClientMenuChanged();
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

  async function saveStock(item: ClientMenuItem, stock: ApiInventory) {
    const draft = stockDrafts[stock.id] ?? {
      stockCount: String(stock.stockCount),
      dailyLimit: stock.dailyLimit === null ? "" : String(stock.dailyLimit),
    };

    const stockCount = Number(draft.stockCount);
    const dailyLimit = draft.dailyLimit.trim() === "" ? null : Number(draft.dailyLimit);

    if (!Number.isSafeInteger(stockCount) || stockCount < 0) {
      setMessage("Stock count must be a whole number of zero or more.");
      return;
    }

    if (
      dailyLimit !== null &&
      (!Number.isSafeInteger(dailyLimit) || dailyLimit < 0)
    ) {
      setMessage("Daily limit must be a whole number of zero or more, or blank for unlimited.");
      return;
    }

    if (stockCount === stock.stockCount && dailyLimit === stock.dailyLimit) {
      setMessage("No stock changes to save.");
      return;
    }

    setSaving(`stock:${stock.id}`);
    setMessage("");

    try {
      const updated = await updateInventory(token, outletId, stock.id, {
        stockCount,
        dailyLimit,
      });

      onInventoryChanged();
      setStockDrafts((previous) => ({
        ...previous,
        [updated.id]: {
          stockCount: String(updated.stockCount),
          dailyLimit: updated.dailyLimit === null ? "" : String(updated.dailyLimit),
        },
      }));
      setMessage(`${item.name} stock updated.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update stock.");
    } finally {
      setSaving("");
    }
  }

  async function assignInventory(item: ClientMenuItem) {
    if (!item.operationalMenuItemId) {
      setMessage("This client menu item is not linked to an operational menu item.");
      return;
    }

    const draft = stockDrafts[`assign:${item.id}`] ?? {
      stockCount: "",
      dailyLimit: "",
    };

    if (draft.stockCount.trim() === "") {
      setMessage("Enter the actual opening stock quantity before assigning inventory.");
      return;
    }

    const stockCount = Number(draft.stockCount);
    const dailyLimit = draft.dailyLimit.trim() === "" ? null : Number(draft.dailyLimit);

    if (!Number.isSafeInteger(stockCount) || stockCount < 0) {
      setMessage("Stock count must be a whole number of zero or more.");
      return;
    }

    if (dailyLimit !== null && (!Number.isSafeInteger(dailyLimit) || dailyLimit < 0)) {
      setMessage("Daily limit must be a whole number of zero or more, or blank for unlimited.");
      return;
    }

    setSaving(`assign:${item.id}`);
    setMessage("");

    try {
      const created = await assignMenuToOutlet(token, {
        outletId,
        menuItemId: item.operationalMenuItemId,
        stockCount,
        dailyLimit,
      });

      onInventoryChanged();
      setStockDrafts((previous) => ({
        ...previous,
        [created.id]: {
          stockCount: String(created.stockCount),
          dailyLimit: created.dailyLimit === null ? "" : String(created.dailyLimit),
        },
      }));
      setMessage(`${item.name} inventory assigned. Available stock: ${created.stockCount}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to assign inventory.");
    } finally {
      setSaving("");
    }
  }

  async function toggleOperationalAvailability(item: ClientMenuItem, stock: ApiInventory) {
    setSaving(`availability:${stock.id}`);
    setMessage("");

    try {
      const updated = await updateInventory(token, outletId, stock.id, {
        isAvailable: !stock.isAvailable,
      });

      onInventoryChanged();
      setMessage(
        updated.isAvailable
          ? `${item.name} is operationally available.`
          : `${item.name} is operationally unavailable.`
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update availability.");
    } finally {
      setSaving("");
    }
  }

  const term = search.toLowerCase();
  const shown = (items ?? []).filter((item) =>
    `${item.name} ${item.clientItemCode ?? ""} ${item.category ?? ""}`
      .toLowerCase()
      .includes(term)
  );

  return (
    <section className="panel" style={{ marginTop: "16px" }}>
      <div className="panel-heading">
        <div>
          <h2>Client Menu List</h2>
          <p>Reference prices per outlet and operational stock controls.</p>
        </div>
      </div>

      <div className="menu-management-toolbar">
        <div className="search-box">
          <span>âŒ•</span>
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
        <div className="table-scroll" style={{ maxHeight: "520px", overflow: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>ITEM CODE</th>
                <th>ITEM NAME</th>
                <th>CATEGORY</th>
                <th>PRICE (â‚¹)</th>
                <th>GST</th>
                <th>CLIENT AVAILABILITY</th>
                <th>CLIENT UPDATE</th>
                <th>STOCK</th>
                <th>SOLD TODAY</th>
                <th>DAILY LIMIT</th>
                <th>REMAINING</th>
                <th>OPERATIONAL STATUS</th>
                <th>STOCK UPDATE</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => {
                const outlet = item.outletPrices[0];
                const available = outlet?.isAvailable ?? false;
                const stock = inventory.find(
                  (row) => row.menuItemId === item.operationalMenuItemId
                );
                const draft = stock
                  ? stockDrafts[stock.id] ?? {
                      stockCount: String(stock.stockCount),
                      dailyLimit: stock.dailyLimit === null ? "" : String(stock.dailyLimit),
                    }
                  : null;
                const remaining = stock
                  ? stock.dailyLimit === null
                    ? stock.stockCount
                    : Math.min(
                        stock.stockCount,
                        Math.max(0, stock.dailyLimit - stock.dailySold)
                      )
                  : null;
                const stockSaving = stock ? saving === `stock:${stock.id}` : false;
                const availabilitySaving = stock
                  ? saving === `availability:${stock.id}`
                  : false;

                return (
                  <tr key={item.id}>
                    <td>{item.clientItemCode || `ROW-${item.sourceRow}`}</td>
                    <td className="strong-cell">{item.name}</td>
                    <td>{item.category || "â€”"}</td>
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
                    <td>{item.gstRate ? `${item.gstRate.replace("%", "")}%` : "â€”"}</td>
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
                    {stock && draft ? (
                      <>
                        <td>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            aria-label={`Stock count for ${item.name}`}
                            value={draft.stockCount}
                            disabled={!canEdit || stockSaving}
                            onChange={(event) =>
                              setStockDrafts((previous) => ({
                                ...previous,
                                [stock.id]: { ...draft, stockCount: event.target.value },
                              }))
                            }
                            style={{ width: "76px", padding: "7px", border: "1px solid #e4e8ed", borderRadius: "5px" }}
                          />
                        </td>
                        <td>{stock.dailySold}</td>
                        <td>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            placeholder="Unlimited"
                            aria-label={`Daily limit for ${item.name}`}
                            value={draft.dailyLimit}
                            disabled={!canEdit || stockSaving}
                            onChange={(event) =>
                              setStockDrafts((previous) => ({
                                ...previous,
                                [stock.id]: { ...draft, dailyLimit: event.target.value },
                              }))
                            }
                            style={{ width: "88px", padding: "7px", border: "1px solid #e4e8ed", borderRadius: "5px" }}
                          />
                        </td>
                        <td>{remaining}</td>
                        <td>
                          <span>{stock.isAvailable ? "Available" : "Unavailable"}</span>
                          <div>
                            <button
                              className={`availability-button ${stock.isAvailable ? "turn-off" : "turn-on"}`}
                              disabled={
                                !canEdit ||
                                availabilitySaving ||
                                (!stock.isAvailable && (remaining ?? 0) <= 0)
                              }
                              onClick={() => void toggleOperationalAvailability(item, stock)}
                            >
                              {stock.isAvailable ? "Mark unavailable" : "Mark available"}
                            </button>
                          </div>
                        </td>
                        <td>
                          <button
                            className="availability-button"
                            disabled={!canEdit || stockSaving || availabilitySaving}
                            onClick={() => void saveStock(item, stock)}
                          >
                            {stockSaving ? "Saving..." : "Save stock"}
                          </button>
                        </td>
                      </>
                    ) : (
                      <td colSpan={6}>
                        {item.operationalMenuItemId ? (
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <span>Not assigned</span>
                            <input
                              aria-label={`Opening stock for ${item.name}`}
                              type="number"
                              min="0"
                              step="1"
                              placeholder="Opening stock"
                              value={stockDrafts[`assign:${item.id}`]?.stockCount ?? ""}
                              disabled={!canEdit || saving === `assign:${item.id}`}
                              onChange={(event) =>
                                setStockDrafts((previous) => ({
                                  ...previous,
                                  [`assign:${item.id}`]: {
                                    stockCount: event.target.value,
                                    dailyLimit: previous[`assign:${item.id}`]?.dailyLimit ?? "",
                                  },
                                }))
                              }
                              style={{ width: "105px", padding: "7px", border: "1px solid #e4e8ed", borderRadius: "5px" }}
                            />
                            <input
                              aria-label={`Daily limit for ${item.name}`}
                              type="number"
                              min="0"
                              step="1"
                              placeholder="Daily limit"
                              value={stockDrafts[`assign:${item.id}`]?.dailyLimit ?? ""}
                              disabled={!canEdit || saving === `assign:${item.id}`}
                              onChange={(event) =>
                                setStockDrafts((previous) => ({
                                  ...previous,
                                  [`assign:${item.id}`]: {
                                    stockCount: previous[`assign:${item.id}`]?.stockCount ?? "",
                                    dailyLimit: event.target.value,
                                  },
                                }))
                              }
                              style={{ width: "95px", padding: "7px", border: "1px solid #e4e8ed", borderRadius: "5px" }}
                            />
                            <button
                              className="availability-button"
                              disabled={!canEdit || saving === `assign:${item.id}`}
                              onClick={() => void assignInventory(item)}
                            >
                              {saving === `assign:${item.id}` ? "Assigning..." : "Assign inventory"}
                            </button>
                          </div>
                        ) : (
                          "Not linked to operational menu"
                        )}
                      </td>
                    )}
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