"use client";

import { useSyncExternalStore } from "react";

export type DashboardSectionId =
  | "kpis"
  | "godownSummary"
  | "recentActivity"
  | "lowStock"
  | "waitingSlips"
  | "chart"
  | "slipsActivity";

export interface DashboardSectionMeta {
  id: DashboardSectionId;
  label: string;
  description: string;
}

export const DASHBOARD_SECTIONS: readonly DashboardSectionMeta[] = [
  { id: "kpis", label: "Key Metrics & Totals", description: "Total boxes, companies, products, low-stock count, and slips waiting." },
  { id: "godownSummary", label: "Godown-wise Stock Summary", description: "Stock totals separated per godown without mixing locations." },
  { id: "recentActivity", label: "Recent Receipts & Deductions", description: "Latest stock received and loading-slip stock deductions." },
  { id: "lowStock", label: "Low-Stock Products", description: "Top urgent low-stock items with optional full grouped tree." },
  { id: "waitingSlips", label: "Slips Waiting", description: "Latest submitted loading slips needing admin review." },
  { id: "chart", label: "Company Stock Chart", description: "Visual comparison across companies (loads when expanded)." },
  { id: "slipsActivity", label: "Today's Slips & Finalization History", description: "Daily slips and 5-day history (loads only when expanded)." },
];

export interface DashboardLayoutPrefs {
  order: DashboardSectionId[];
  hidden: DashboardSectionId[];
  collapsed: DashboardSectionId[];
}

export const DEFAULT_LAYOUT: DashboardLayoutPrefs = {
  order: ["kpis", "godownSummary", "recentActivity", "lowStock", "waitingSlips", "chart", "slipsActivity"],
  hidden: [],
  collapsed: ["chart", "slipsActivity"],
};

const STORAGE_KEY = "kbm:admin-dashboard-layout:v4";
const ALL_IDS = new Set<DashboardSectionId>(DEFAULT_LAYOUT.order);
const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cachedParsed: DashboardLayoutPrefs = DEFAULT_LAYOUT;

function sanitize(raw: unknown): DashboardLayoutPrefs {
  if (!raw || typeof raw !== "object") return DEFAULT_LAYOUT;
  const obj = raw as Partial<DashboardLayoutPrefs>;
  const validList = (arr: unknown): DashboardSectionId[] =>
    Array.isArray(arr) ? arr.filter((x): x is DashboardSectionId => typeof x === "string" && ALL_IDS.has(x as DashboardSectionId)) : [];
  const seen = new Set<DashboardSectionId>();
  const order: DashboardSectionId[] = [];
  for (const id of [...validList(obj.order), ...DEFAULT_LAYOUT.order]) {
    if (!seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  return {
    order,
    hidden: [...new Set(validList(obj.hidden))],
    collapsed: [...new Set(validList(obj.collapsed))],
  };
}

function getSnapshot(): DashboardLayoutPrefs {
  if (typeof window === "undefined") return DEFAULT_LAYOUT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedParsed;
    cachedRaw = raw;
    cachedParsed = raw ? sanitize(JSON.parse(raw)) : DEFAULT_LAYOUT;
    return cachedParsed;
  } catch {
    return DEFAULT_LAYOUT;
  }
}

function getServerSnapshot(): DashboardLayoutPrefs {
  return DEFAULT_LAYOUT;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

function saveLayout(next: DashboardLayoutPrefs) {
  const clean = sanitize(next);
  const raw = JSON.stringify(clean);
  cachedRaw = raw;
  cachedParsed = clean;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, raw);
    } catch {
      // Ignore quota/storage errors in private browsing.
    }
  }
  for (const cb of listeners) cb();
}

export function useDashboardLayout() {
  const prefs = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  return {
    prefs,
    toggleVisible: (id: DashboardSectionId) => {
      const hidden = prefs.hidden.includes(id) ? prefs.hidden.filter((x) => x !== id) : [...prefs.hidden, id];
      saveLayout({ ...prefs, hidden });
    },
    toggleCollapsed: (id: DashboardSectionId) => {
      const collapsed = prefs.collapsed.includes(id) ? prefs.collapsed.filter((x) => x !== id) : [...prefs.collapsed, id];
      saveLayout({ ...prefs, collapsed });
    },
    moveSection: (id: DashboardSectionId, delta: -1 | 1) => {
      const idx = prefs.order.indexOf(id);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prefs.order.length) return;
      const order = [...prefs.order];
      const [item] = order.splice(idx, 1);
      order.splice(nextIdx, 0, item!);
      saveLayout({ ...prefs, order });
    },
    reset: () => saveLayout(DEFAULT_LAYOUT),
  };
}
