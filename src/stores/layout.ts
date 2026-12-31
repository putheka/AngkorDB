import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { GIVE } from "@/lib/splitter";
import { MAIN_WINDOW, windowLabel } from "@/lib/windowEvents";

export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 480;
export const SIDEBAR_DEFAULT = 272;
export const DETAIL_MIN = 280;
export const DETAIL_MAX = 640;
export const DETAIL_DEFAULT = 360;

const clampWidth = (width: number) =>
  Math.min(Math.max(Math.round(width), SIDEBAR_MIN), SIDEBAR_MAX);

const clampDetail = (width: number) =>
  Math.min(Math.max(Math.round(width), DETAIL_MIN), DETAIL_MAX);

/** While its edge is dragged a panel may be a little past its limits. */
const loose = (width: number, min: number, max: number) =>
  Math.min(Math.max(Math.round(width), min - GIVE), max + GIVE);

/** Every window keeps its own sizes. One without any starts like the first window. */
function storageOfThisWindow() {
  const all = localStorage;
  const label = windowLabel();
  const own = (name: string) => (label === MAIN_WINDOW ? name : `${name}:${label}`);
  return {
    getItem: (name: string) => all.getItem(own(name)) ?? all.getItem(name),
    setItem: (name: string, value: string) => all.setItem(own(name), value),
    removeItem: (name: string) => all.removeItem(own(name)),
  };
}

interface LayoutState {
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  /** The row detail panel on the right of a table (Space). */
  detailOpen: boolean;
  detailWidth: number;
  /** The window is too narrow for the explorer beside the tabs: it slides over them instead. */
  narrow: boolean;
  /** The explorer is over the tabs right now (narrow windows only). */
  drawerOpen: boolean;
  /** The hidden explorer is over the tabs while the pointer is on it. */
  peeking: boolean;
  setPeeking: (peeking: boolean) => void;
  setNarrow: (narrow: boolean) => void;
  closeDrawer: () => void;
  setDetailWidth: (width: number) => void;
  toggleDetail: () => void;
  setSidebarWidth: (width: number) => void;
  toggleSidebar: () => void;
}

/** What survives a restart. Anything unexpected in storage falls back to the defaults. */
function readSaved(
  value: unknown,
): Partial<Pick<LayoutState, "sidebarWidth" | "sidebarCollapsed" | "detailOpen" | "detailWidth">> {
  if (typeof value !== "object" || value === null) return {};
  const saved: ReturnType<typeof readSaved> = {};
  if ("sidebarWidth" in value && typeof value.sidebarWidth === "number") {
    if (Number.isFinite(value.sidebarWidth)) saved.sidebarWidth = clampWidth(value.sidebarWidth);
  }
  if ("sidebarCollapsed" in value && typeof value.sidebarCollapsed === "boolean") {
    saved.sidebarCollapsed = value.sidebarCollapsed;
  }
  if ("detailOpen" in value && typeof value.detailOpen === "boolean") {
    saved.detailOpen = value.detailOpen;
  }
  if ("detailWidth" in value && typeof value.detailWidth === "number") {
    if (Number.isFinite(value.detailWidth)) saved.detailWidth = clampDetail(value.detailWidth);
  }
  return saved;
}

export const useLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      sidebarWidth: SIDEBAR_DEFAULT,
      sidebarCollapsed: false,
      detailOpen: false,
      detailWidth: DETAIL_DEFAULT,
      narrow: false,
      drawerOpen: false,
      peeking: false,
      setPeeking: (peeking) => set((s) => (s.peeking === peeking ? s : { peeking })),
      // In a narrow window the details would cover the rows, so they wait until asked for.
      setNarrow: (narrow) =>
        set({
          narrow,
          drawerOpen: false,
          peeking: false,
          ...(narrow ? { detailOpen: false } : {}),
        }),
      closeDrawer: () => set({ drawerOpen: false, peeking: false }),
      setDetailWidth: (width) => set({ detailWidth: loose(width, DETAIL_MIN, DETAIL_MAX) }),
      toggleDetail: () => set((s) => ({ detailOpen: !s.detailOpen })),
      setSidebarWidth: (width) => set({ sidebarWidth: loose(width, SIDEBAR_MIN, SIDEBAR_MAX) }),
      toggleSidebar: () =>
        set((s) => ({
          peeking: false,
          ...(s.narrow ? { drawerOpen: !s.drawerOpen } : { sidebarCollapsed: !s.sidebarCollapsed }),
        })),
    }),
    {
      name: "angkordb.layout",
      version: 1,
      // If storage is blocked (private window, cleared site data) the layout just isn't remembered.
      storage: createJSONStorage(storageOfThisWindow),
      partialize: ({ sidebarWidth, sidebarCollapsed, detailOpen, detailWidth }) => ({
        sidebarWidth,
        sidebarCollapsed,
        detailOpen,
        detailWidth,
      }),
      merge: (saved, current) => ({ ...current, ...readSaved(saved) }),
    },
  ),
);
