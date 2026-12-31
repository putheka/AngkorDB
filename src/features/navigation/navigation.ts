/** The places visited, and the way back to them (ANG-152). */
import { create } from "zustand";

import { useTableViews, type TableView } from "@/features/grid/tableViews";
import { emptyHistory, travel, visit, type History } from "@/features/navigation/history";
import { useSessionStore } from "@/stores/session";
import { useTabsStore, type Tab } from "@/stores/tabs";

export interface Place {
  connectionId: string;
  tab: Tab;
  /** How a table tab was sorted, paged, filtered and shown; `null` for other tabs. */
  view: TableView | null;
}

interface NavigationState {
  history: History<Place>;
}

export const useNavigation = create<NavigationState>()(() => ({ history: emptyHistory<Place>() }));

/** Set while going somewhere in the history, which must not count as a new visit. */
let travelling = false;

function placeOf(tab: Tab | undefined): Place | null {
  const connectionId = useSessionStore.getState().activeConnectionId;
  if (!tab || !connectionId) return null;
  return { connectionId, tab, view: useTableViews.getState().views[tab.id] ?? null };
}

const currentPlace = () => {
  const { tabs, activeId } = useTabsStore.getState();
  return placeOf(tabs.find((t) => t.id === activeId));
};

/** A closed query or notebook is gone with its text; the rest can be opened again. */
const REOPENABLE = new Set<Tab["kind"]>(["table", "activity", "roles", "diagram", "search"]);

function usable(place: Place): boolean {
  return (
    place.connectionId === useSessionStore.getState().activeConnectionId &&
    (REOPENABLE.has(place.tab.kind) ||
      useTabsStore.getState().tabs.some((t) => t.id === place.tab.id))
  );
}

/** The places `steps` can be counted against, newest first. */
export const placesBehind = (history: History<Place>) => history.back.filter(usable).reverse();
export const placesAhead = (history: History<Place>) => history.forward.filter(usable).reverse();

function show({ tab, view }: Place) {
  if (view) useTableViews.getState().update(tab.id, view);
  const tabs = useTabsStore.getState();
  if (tabs.tabs.some((t) => t.id === tab.id)) return tabs.activate(tab.id);
  // Reopened as a kept tab, so nothing else is replaced on the way back.
  if (tab.kind === "table") {
    tabs.openTable({ schema: tab.schema, name: tab.name, kind: tab.objectKind }, true);
  } else if (tab.kind === "activity") tabs.openActivity();
  else if (tab.kind === "roles") tabs.openRoles();
  else if (tab.kind === "diagram") tabs.openDiagram(tab.schema);
  else if (tab.kind === "search") tabs.openSearch(tab.schema);
}

/** Back (negative) or forward through the places visited. `false` when there is nowhere to go. */
export function go(steps: number): boolean {
  const here = currentPlace();
  if (!here) return false;
  const found = travel(useNavigation.getState().history, steps, here, usable);
  if (!found) return false;
  useNavigation.setState({ history: found.history });
  travelling = true;
  try {
    show(found.target);
  } finally {
    travelling = false;
  }
  return true;
}

/**
 * Before the front table is changed in place (following a key back into the same table), keep
 * what it shows now. Moving to another tab is remembered without asking.
 */
export function rememberBeforeChanging(tabId: string) {
  if (useTabsStore.getState().activeId !== tabId) return;
  const here = currentPlace();
  if (here) useNavigation.setState((s) => ({ history: visit(s.history, here) }));
}

useTabsStore.subscribe((state, before) => {
  if (travelling || state.activeId === before.activeId) return;
  // From one half to the other: both places are still in sight.
  if (state.split?.other === before.activeId && before.split?.other === state.activeId) return;
  const left = placeOf(before.tabs.find((t) => t.id === before.activeId));
  if (left) useNavigation.setState((s) => ({ history: visit(s.history, left) }));
});
