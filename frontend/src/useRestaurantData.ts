import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  API_BASE_URL,
  ApiError,
  ORDER_PAGE_SIZE,
  getInventory,
  getKitchenQueue,
  getOutletOrders,
  getOutlets,
  getStations,
  type ApiInventory,
  type ApiOrder,
  type ApiOutlet,
  type ApiStation,
} from "./services/api";
import type { Staff } from "./services/auth";
import { businessDayStart } from "./mapping";

/* Server data for every outlet this staff member can use.
   The backend is the source of truth: socket events only trigger a re-fetch. */

export type OutletData = {
  inventory: ApiInventory[];
  orders: ApiOrder[];
  historyCapped: boolean;
};

const POLL_MS = 20_000;

/** Roles without a permission get 403; treat that as "nothing to show". */
async function orEmpty<T>(request: Promise<T[]>): Promise<T[]> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) return [];
    throw error;
  }
}

/** Latest history, plus every order of the current business day. */
async function loadOrders(token: string, outletId: string) {
  const history = await getOutletOrders(token, outletId);
  const byId = new Map(history.map((order) => [order.id, order]));
  const historyCapped = history.length === ORDER_PAGE_SIZE;
  const from = businessDayStart().toISOString();

  // Page back through today so that day-close totals stay complete.
  let page = history;
  while (page.length === ORDER_PAGE_SIZE) {
    const to = page[page.length - 1].createdAt;
    if (to < from) break;
    page = await getOutletOrders(token, outletId, { from, to });
    const before = byId.size;
    page.forEach((order) => byId.set(order.id, order));
    if (byId.size === before) break;
  }

  const orders = [...byId.values()].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );

  return { orders, historyCapped };
}

export function useRestaurantData(
  token: string,
  staff: Staff,
  selectedOutlet: string,
  stationId: string
) {
  const [outlets, setOutlets] = useState<ApiOutlet[] | null>(null);
  const [byOutlet, setByOutlet] = useState<Record<string, OutletData>>({});
  const [stations, setStations] = useState<ApiStation[]>([]);
  const [queue, setQueue] = useState<ApiOrder[]>([]);
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Only the newest request for a key may write its result.
  const latest = useRef<Record<string, number>>({});
  const stationRef = useRef(stationId);
  const outletRef = useRef(selectedOutlet);
  const socketRef = useRef<Socket | null>(null);

  const report = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : "Unable to load data.");
  }, []);

  /* Outlets */
  useEffect(() => {
    let active = true;

    getOutlets(token)
      .then((list) => {
        if (!active) return;
        setOutlets(
          list.filter(
            (outlet) =>
              outlet.isActive && ((staff.role === "OWNER" || staff.role === "ADMIN") || !staff.outletId || outlet.id === staff.outletId)
          )
        );
      })
      .catch((reason) => {
        if (!active) return;
        // Kitchen staff cannot list outlets; use their assigned one.
        if (reason instanceof ApiError && reason.status === 403 && staff.outletId) {
          setOutlets([
            { id: staff.outletId, name: "My Outlet", code: "", isActive: true },
          ]);
        } else {
          report(reason);
        }
      });

    return () => {
      active = false;
    };
  }, [token, staff.outletId, staff.role, report, attempt]);

  const refreshOutlet = useCallback(
    async (outletId: string) => {
      const sequence = (latest.current[outletId] ?? 0) + 1;
      latest.current[outletId] = sequence;

      try {
        const [inventory, orderData] = await Promise.all([
          orEmpty(getInventory(token, outletId)),
          loadOrders(token, outletId),
        ]);

        if (latest.current[outletId] !== sequence) return;

        setByOutlet((previous) => ({
          ...previous,
          [outletId]: { inventory, ...orderData },
        }));
        setError("");
      } catch (reason) {
        report(reason);
      }
    },
    [token, report]
  );

  const refreshQueue = useCallback(async () => {
    const outletId = outletRef.current;
    const station = stationRef.current;
    const sequence = (latest.current.queue ?? 0) + 1;
    latest.current.queue = sequence;

    if (!station) {
      setQueue([]);
      return;
    }

    try {
      const orders = await getKitchenQueue(token, outletId, station);
      if (latest.current.queue === sequence) setQueue(orders);
    } catch (reason) {
      report(reason);
    }
  }, [token, report]);

  const refreshAll = useCallback(async () => {
    if (!outlets) {
      setAttempt((value) => value + 1);
      return;
    }
    await Promise.all([
      ...outlets.map((outlet) => refreshOutlet(outlet.id)),
      refreshQueue(),
    ]);
  }, [outlets, refreshOutlet, refreshQueue]);

  useEffect(() => {
    void refreshAll();
    // Load once the outlet list arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outlets]);

  /* Stations and station queue */
  useEffect(() => {
    let active = true;
    outletRef.current = selectedOutlet;
    setStations([]);

    if (!selectedOutlet || selectedOutlet === "all") return;

    orEmpty(getStations(token, selectedOutlet))
      .then((list) => {
        if (active) setStations(list.filter((station) => station.isActive));
      })
      .catch(report);

    return () => {
      active = false;
    };
  }, [token, selectedOutlet, report]);

  const joinStation = useCallback(() => {
    const socket = socketRef.current;
    if (!socket?.connected || !stationRef.current) return;

    socket.emit(
      "station:join",
      { stationId: stationRef.current },
      (reply: { success: boolean; message?: string }) => {
        // Outlet events still arrive, so this is a warning only.
        if (!reply.success) console.warn("Station join:", reply.message);
      }
    );
  }, []);

  useEffect(() => {
    stationRef.current = stationId;
    setQueue([]);
    joinStation();
    void refreshQueue();
  }, [stationId, joinStation, refreshQueue]);

  /* Socket.IO: the server puts the socket in its outlet room on connect. */
  const refreshAllRef = useRef(refreshAll);
  useEffect(() => {
    refreshAllRef.current = refreshAll;
  }, [refreshAll]);

  useEffect(() => {
    const socket = io(API_BASE_URL, { auth: { token } });
    socketRef.current = socket;

    let debounce: number | undefined;
    let retry: number | undefined;

    // One action can emit to both the outlet and station rooms.
    const pending = new Set<string>();
    const changed = (payload?: { outletId?: string }) => {
      if (payload?.outletId) pending.add(payload.outletId);
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => {
        pending.forEach((outletId) => void refreshOutlet(outletId));
        pending.clear();
        void refreshQueue();
      }, 150);
    };

    const events = [
      "order:created",
      "new-ticket",
      "order:status_updated",
      "order:cancelled",
      "inventory:updated",
    ];
    events.forEach((event) => socket.on(event, changed));

    socket.on("connect", () => {
      setLive(true);
      joinStation();
      // Catch up on anything missed while disconnected.
      void refreshAllRef.current();
    });

    socket.on("disconnect", (reason) => {
      setLive(false);
      if (reason === "io server disconnect") socket.connect();
    });

    socket.on("connect_error", () => {
      setLive(false);
      // Network errors retry automatically. A server rejection does not, so
      // probe over REST (which logs out on 401) and try again later.
      if (!socket.active) {
        void refreshAllRef.current();
        retry = window.setTimeout(() => socket.connect(), 10_000);
      }
    });

    return () => {
      window.clearTimeout(debounce);
      window.clearTimeout(retry);
      events.forEach((event) => socket.off(event, changed));
      socket.off("connect");
      socket.off("disconnect");
      socket.off("connect_error");
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, joinStation, refreshOutlet, refreshQueue]);

  /* Poll only while the live connection is down. */
  useEffect(() => {
    if (live) return;

    const timer = window.setInterval(() => void refreshAllRef.current(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [live]);

  /** Show a server response immediately, ahead of the next re-fetch. */
  const applyOrder = useCallback((order: ApiOrder) => {
    setByOutlet((previous) => {
      const current = previous[order.outletId];
      if (!current) return previous;
      const exists = current.orders.some((item) => item.id === order.id);

      return {
        ...previous,
        [order.outletId]: {
          ...current,
          orders: exists
            ? current.orders.map((item) => (item.id === order.id ? order : item))
            : [order, ...current.orders],
        },
      };
    });
  }, []);

  return {
    outlets,
    byOutlet,
    stations,
    queue,
    error,
    live,
    refreshAll,
    refreshOutlet,
    refreshQueue,
    applyOrder,
  };
}
