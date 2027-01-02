import { useEffect, useMemo, useState } from "react";
import {
  createPongalAdminEvent,
  updatePongalEventConfig,
  createPongalAdminMenuItem,
  updatePongalAdminMenuItem,
  configurePongalOutletMenuItem,
  createPongalAdminSlot,
  updatePongalAdminSlot,
  type PongalAdminOverview,
} from "./services/api";

type Props = {
  token: string;
  overview: PongalAdminOverview;
  eventId: string;
  onRefresh: (eventId?: string) => Promise<unknown>;
};

type MenuItem = PongalAdminOverview["menuItems"][number];

function dateField(value: string): string {
  return value ? value.slice(0, 10) : "";
}

function localEventDateTime(date: string, time: string): string {
  return new Date(`${date}T${time}:00+05:30`).toISOString();
}

export default function PongalConfiguration({
  token,
  overview,
  eventId,
  onRefresh,
}: Props) {
  const [outletId, setOutletId] = useState(
    overview.outlets[0]?.id ?? "",
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const [newEventName, setNewEventName] = useState("");
  const [newEventSlug, setNewEventSlug] = useState("pongal-special-thali-2027");
  const [newEventDate, setNewEventDate] = useState("2027-01-14");
  const [newBookingOpenDate, setNewBookingOpenDate] = useState("2027-01-02");
  const [newBookingCloseDate, setNewBookingCloseDate] = useState("2027-01-14");

  const [eventName, setEventName] = useState(overview.event.name);
  const [dailyLimit, setDailyLimit] = useState(String(overview.event.dailyLimit ?? ""));
  const [eventDate, setEventDate] = useState(dateField(overview.event.eventDate));
  const [bookingOpenDate, setBookingOpenDate] = useState(
    dateField(overview.event.bookingOpenDate),
  );
  const [bookingCloseDate, setBookingCloseDate] = useState(
    dateField(overview.event.bookingCloseDate),
  );

  const [newMenuName, setNewMenuName] = useState("");
  const [newMenuDescription, setNewMenuDescription] = useState("");
  const [newMenuCategory, setNewMenuCategory] = useState("");

  const [menuNameDrafts, setMenuNameDrafts] = useState<Record<string, string>>({});
  const [menuActiveDrafts, setMenuActiveDrafts] = useState<Record<string, boolean>>({});
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [availabilityDrafts, setAvailabilityDrafts] = useState<Record<string, boolean>>({});

  const [slotStart, setSlotStart] = useState("08:00");
  const [slotEnd, setSlotEnd] = useState("09:00");
  const [slotCapacity, setSlotCapacity] = useState("50");
  const [capacityDrafts, setCapacityDrafts] = useState<Record<string, string>>({});
  const [slotActiveDrafts, setSlotActiveDrafts] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setEventName(overview.event.name);
    setEventDate(dateField(overview.event.eventDate));
    setBookingOpenDate(dateField(overview.event.bookingOpenDate));
    setBookingCloseDate(dateField(overview.event.bookingCloseDate));
    setDailyLimit(String(overview.event.dailyLimit ?? ""));
    setOutletId((current) =>
      overview.outlets.some((outlet) => outlet.id === current)
        ? current
        : overview.outlets[0]?.id ?? "",
    );
  }, [
    overview.event.id,
    overview.event.name,
    overview.event.eventDate,
    overview.event.bookingOpenDate,
    overview.event.bookingCloseDate,
    overview.event.dailyLimit,
    overview.outlets,
  ]);

  const selectedOutlet = overview.outlets.find(
    (outlet) => outlet.id === outletId,
  );

  const sharedMenuItems = useMemo(
    () => [...(overview.menuItems ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [overview.menuItems],
  );

  function existingOutletItem(menuItemId: string) {
    return selectedOutlet?.pongalOutletItems.find(
      (entry) => entry.menuItem.id === menuItemId,
    );
  }

  async function finishSave(successMessage: string, refreshEventId = eventId) {
    await onRefresh(refreshEventId);
    setMessage(successMessage);
  }

  async function createEvent() {
    if (
      !newEventName.trim() ||
      !newEventSlug.trim() ||
      !newEventDate ||
      !newBookingOpenDate ||
      !newBookingCloseDate
    ) {
      setMessage("Complete all new event fields.");
      return;
    }

    if (
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(newEventSlug.trim()) ||
      newBookingOpenDate > newBookingCloseDate ||
      newBookingCloseDate > newEventDate
    ) {
      setMessage("Check the event slug and booking date order.");
      return;
    }

    setSaving(true);
    setMessage("");

    try {
      const created = await createPongalAdminEvent(token, {
        name: newEventName.trim(),
        slug: newEventSlug.trim(),
        eventDate: newEventDate,
        bookingOpenDate: newBookingOpenDate,
        bookingCloseDate: newBookingCloseDate,
      });

      setNewEventName("");
      await finishSave("New Pongal event created successfully.", created.id);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Unable to create Pongal event.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function saveEvent() {
    setSaving(true);
    setMessage("");

    try {
      await updatePongalEventConfig(token, {
        name: eventName,
        eventDate,
        bookingOpenDate,
        bookingCloseDate,
        dailyLimit,
      }, eventId);
      await finishSave("Pongal event settings saved.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to save event settings.");
    } finally {
      setSaving(false);
    }
  }

  async function addMenuItem() {
    if (!newMenuName.trim()) {
      setMessage("Enter a menu item name.");
      return;
    }

    if (!outletId) {
      setMessage("Select an outlet first.");
      return;
    }

    setSaving(true);
    setMessage("");

    try {
      const created = await createPongalAdminMenuItem(token, {
        name: newMenuName.trim(),
        description: newMenuDescription.trim() || null,
        category: newMenuCategory.trim() || null,
      }, eventId);

      await configurePongalOutletMenuItem(token, outletId, created.id, {
        isAvailable: false,
      }, eventId);

      setNewMenuName("");
      setNewMenuDescription("");
      setNewMenuCategory("");
      await finishSave("Menu item created. Set its outlet price and availability below.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? `Menu item operation: ${error.message}`
          : "Unable to create menu item.",
      );
      await onRefresh(eventId);
    } finally {
      setSaving(false);
    }
  }

  async function saveSharedMenuItem(item: MenuItem) {
    setSaving(true);
    setMessage("");

    try {
      await updatePongalAdminMenuItem(token, item.id, {
        name: menuNameDrafts[item.id] ?? item.name,
        isActive: menuActiveDrafts[item.id] ?? item.isActive,
      }, eventId);
      await finishSave(`${item.name} menu details updated.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update menu item.");
    } finally {
      setSaving(false);
    }
  }

  async function saveOutletMenuItem(item: MenuItem) {
    if (!selectedOutlet) {
      setMessage("Select an outlet first.");
      return;
    }

    const existing = existingOutletItem(item.id);
    const rawPrice = priceDrafts[item.id] ??
      (existing?.price == null ? "" : String(existing.price));
    const isAvailable =
      availabilityDrafts[item.id] ?? existing?.isAvailable ?? false;

    setSaving(true);
    setMessage("");

    try {
      await configurePongalOutletMenuItem(
        token,
        selectedOutlet.id,
        item.id,
        {
          price: rawPrice.trim() === "" ? null : Number(rawPrice),
          isAvailable,
        },
        eventId,
      );
      await finishSave(`${item.name} settings saved for ${selectedOutlet.name}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to save outlet menu settings.");
    } finally {
      setSaving(false);
    }
  }

  async function addSlot() {
    if (!selectedOutlet) {
      setMessage("Select an outlet first.");
      return;
    }

    if (!slotStart || !slotEnd || Number(slotCapacity) < 1) {
      setMessage("Enter a valid slot time and positive capacity.");
      return;
    }

    setSaving(true);
    setMessage("");

    try {
      await createPongalAdminSlot(token, selectedOutlet.id, {
        startsAt: localEventDateTime(eventDate, slotStart),
        endsAt: localEventDateTime(eventDate, slotEnd),
        capacity: Number(slotCapacity),
        isActive: true,
      }, eventId);
      await finishSave(`Collection slot created for ${selectedOutlet.name}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to create collection slot.");
    } finally {
      setSaving(false);
    }
  }

  async function saveSlot(slot: PongalAdminOverview["outlets"][number]["pongalSlots"][number]) {
    const capacity = Number(capacityDrafts[slot.id] ?? slot.capacity);
    const isActive = slotActiveDrafts[slot.id] ?? slot.isActive;

    if (!Number.isInteger(capacity) || capacity < 1) {
      setMessage("Slot capacity must be a positive whole number.");
      return;
    }

    setSaving(true);
    setMessage("");

    try {
      await updatePongalAdminSlot(token, slot.id, {
        capacity,
        isActive,
      }, eventId);
      await finishSave("Collection slot updated.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update collection slot.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pongal-config-layout">
      {message && (
        <div className="pongal-notice" role="status">
          {message}
        </div>
      )}

      <section className="pongal-panel">
        <div className="pongal-panel-heading">
          <div>
            <h2>Create New Event</h2>
            <p>Create a separate Pongal event with its own booking window. Only OWNER or ADMIN can perform this action.</p>
          </div>
        </div>

        <div className="pongal-form">
          <label>
            New event name
            <input
              value={newEventName}
              onChange={(event) => setNewEventName(event.target.value)}
              placeholder="Example: Pongal Special Thali 2027"
            />
          </label>
          <label>
            URL slug
            <input
              value={newEventSlug}
              onChange={(event) => setNewEventSlug(event.target.value)}
              placeholder="pongal-special-thali-2027"
            />
          </label>
          <label>
            Event date
            <input type="date" value={newEventDate} onChange={(event) => setNewEventDate(event.target.value)} />
          </label>
          <label>
            Booking opens
            <input type="date" value={newBookingOpenDate} onChange={(event) => setNewBookingOpenDate(event.target.value)} />
          </label>
          <label>
            Booking closes
            <input type="date" value={newBookingCloseDate} onChange={(event) => setNewBookingCloseDate(event.target.value)} />
          </label>
          <button
            className="pongal-primary-button"
            disabled={saving}
            onClick={() => void createEvent()}
          >
            Create New Event
          </button>
        </div>
      </section>

      <section className="pongal-panel">
        <div className="pongal-panel-heading">
          <div>
            <h2>Event Settings</h2>
            <p>Update the shared Pongal event and booking window.</p>
          </div>
        </div>

        <div className="pongal-form">
          <label>
            Event name
            <input value={eventName} onChange={(event) => setEventName(event.target.value)} />
          </label>
          <label>
            Event date
            <input type="date" value={eventDate} onChange={(event) => setEventDate(event.target.value)} />
          </label>
          <label>
            Booking opens
            <input type="date" value={bookingOpenDate} onChange={(event) => setBookingOpenDate(event.target.value)} />
          </label>
          <label>
            Booking closes
            <input type="date" value={bookingCloseDate} onChange={(event) => setBookingCloseDate(event.target.value)} />
          </label>
          <label>
            Daily limit per outlet (empty = no limit)
            <input type="number" min="1" value={dailyLimit} onChange={(event) => setDailyLimit(event.target.value)} />
          </label>
          <button className="pongal-primary-button" disabled={saving} onClick={() => void saveEvent()}>
            Save Event Settings
          </button>
        </div>
      </section>

      <section className="pongal-panel">
        <div className="pongal-panel-heading">
          <div>
            <h2>Outlet Configuration</h2>
            <p>Choose an outlet to configure prices, availability, and collection slots.</p>
          </div>
        </div>

        <label className="pongal-config-outlet">
          Select outlet
          <select value={outletId} onChange={(event) => setOutletId(event.target.value)}>
            {overview.outlets.map((outlet) => (
              <option key={outlet.id} value={outlet.id}>
                {outlet.name} ({outlet.code})
              </option>
            ))}
          </select>
        </label>
        {!selectedOutlet && <p>No outlet is available for configuration.</p>}
      </section>

      <section className="pongal-panel">
        <div className="pongal-panel-heading">
          <div>
            <h2>Create Shared Menu Item</h2>
            <p>Shared menu names are used by all outlets. Prices and availability are configured separately.</p>
          </div>
        </div>

        <div className="pongal-form">
          <label>
            Menu item name
            <input value={newMenuName} onChange={(event) => setNewMenuName(event.target.value)} placeholder="Example: Pongal Special Thali" />
          </label>
          <label>
            Category
            <input value={newMenuCategory} onChange={(event) => setNewMenuCategory(event.target.value)} placeholder="Example: Special Thali" />
          </label>
          <label>
            Description
            <input value={newMenuDescription} onChange={(event) => setNewMenuDescription(event.target.value)} placeholder="Optional description" />
          </label>
          <button className="pongal-primary-button" disabled={saving || !selectedOutlet} onClick={() => void addMenuItem()}>
            Create Menu Item
          </button>
        </div>
      </section>

      <section className="pongal-panel">
        <div className="pongal-panel-heading">
          <div>
            <h2>Shared Menu Items</h2>
            <p>Edit a shared name or deactivate an item without deleting booking history.</p>
          </div>
        </div>

        {sharedMenuItems.length === 0 ? (
          <p className="pongal-small-note">No configured menu items found yet. Create the first shared menu item above.</p>
        ) : (
          <div className="pongal-config-list">
            {sharedMenuItems.map((item) => (
              <div className="pongal-config-row" key={item.id}>
                <label>
                  Menu name
                  <input
                    value={menuNameDrafts[item.id] ?? item.name}
                    onChange={(event) => setMenuNameDrafts((current) => ({
                      ...current,
                      [item.id]: event.target.value,
                    }))}
                  />
                </label>
                <label className="pongal-config-check">
                  <input
                    type="checkbox"
                    checked={menuActiveDrafts[item.id] ?? item.isActive}
                    onChange={(event) => setMenuActiveDrafts((current) => ({
                      ...current,
                      [item.id]: event.target.checked,
                    }))}
                  />
                  Active for event
                </label>
                <button className="pongal-secondary-button" disabled={saving} onClick={() => void saveSharedMenuItem(item)}>
                  Save Menu
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="pongal-panel">
        <div className="pongal-panel-heading">
          <div>
            <h2>Outlet Prices and Availability</h2>
            <p>
              {selectedOutlet?.name ?? "Select an outlet"}: set the price and enable or disable each shared item.
            </p>
          </div>
        </div>

        {sharedMenuItems.length === 0 ? (
          <p className="pongal-small-note">Create a shared menu item to configure outlet prices.</p>
        ) : (
          <div className="pongal-config-list">
            {sharedMenuItems.map((item) => {
              const existing = existingOutletItem(item.id);
              return (
                <div className="pongal-config-row" key={item.id}>
                  <strong>{item.name}</strong>
                  <label>
                    Price (INR)
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={priceDrafts[item.id] ?? (existing?.price == null ? "" : String(existing.price))}
                      onChange={(event) => setPriceDrafts((current) => ({
                        ...current,
                        [item.id]: event.target.value,
                      }))}
                      placeholder="Enter price"
                    />
                  </label>
                  <label className="pongal-config-check">
                    <input
                      type="checkbox"
                      checked={availabilityDrafts[item.id] ?? existing?.isAvailable ?? false}
                      onChange={(event) => setAvailabilityDrafts((current) => ({
                        ...current,
                        [item.id]: event.target.checked,
                      }))}
                    />
                    Available at this outlet
                  </label>
                  <button className="pongal-secondary-button" disabled={saving || !selectedOutlet || !item.isActive} onClick={() => void saveOutletMenuItem(item)}>
                    Save Outlet Price
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="pongal-panel">
        <div className="pongal-panel-heading">
          <div>
            <h2>Collection Slots</h2>
            <p>Create hourly pickup slots and manage capacity for {selectedOutlet?.name ?? "the selected outlet"}.</p>
          </div>
        </div>

        <div className="pongal-form">
          <label>
            Start time
            <input type="time" value={slotStart} onChange={(event) => setSlotStart(event.target.value)} />
          </label>
          <label>
            End time
            <input type="time" value={slotEnd} onChange={(event) => setSlotEnd(event.target.value)} />
          </label>
          <label>
            Capacity
            <input type="number" min="1" step="1" value={slotCapacity} onChange={(event) => setSlotCapacity(event.target.value)} />
          </label>
          <button className="pongal-primary-button" disabled={saving || !selectedOutlet} onClick={() => void addSlot()}>
            Create Collection Slot
          </button>
        </div>

        {!selectedOutlet?.pongalSlots?.length ? (
          <p className="pongal-small-note">No collection slots configured for this outlet.</p>
        ) : (
          <div className="pongal-config-list">
            {selectedOutlet.pongalSlots.map((slot) => (
              <div className="pongal-config-row" key={slot.id}>
                <strong>
                  {new Date(slot.startsAt).toLocaleTimeString("en-IN", {
                    timeZone: "Asia/Kolkata",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                  {" – "}
                  {new Date(slot.endsAt).toLocaleTimeString("en-IN", {
                    timeZone: "Asia/Kolkata",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                  <small className="pongal-small-note">
                    {" "}({slot.reservedQuantity}/{slot.capacity} reserved)
                  </small>
                </strong>
                <label>
                  Capacity
                  <input
                    type="number"
                    min={slot.reservedQuantity}
                    step="1"
                    value={capacityDrafts[slot.id] ?? String(slot.capacity)}
                    onChange={(event) => setCapacityDrafts((current) => ({
                      ...current,
                      [slot.id]: event.target.value,
                    }))}
                  />
                </label>
                <label className="pongal-config-check">
                  <input
                    type="checkbox"
                    checked={slotActiveDrafts[slot.id] ?? slot.isActive}
                    onChange={(event) => setSlotActiveDrafts((current) => ({
                      ...current,
                      [slot.id]: event.target.checked,
                    }))}
                  />
                  Active
                </label>
                <button className="pongal-secondary-button" disabled={saving} onClick={() => void saveSlot(slot)}>
                  Save Slot
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
