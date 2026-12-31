import { useEffect } from "react";

import { AREAS, nextArea, type Area } from "@/features/focus/order";
import { useShortcut } from "@/features/shortcuts/registry";

/** Where the focus was in each area, to come back to the same place. */
const lastIn = new Map<Area, HTMLElement>();

const FOCUSABLE =
  ':is(a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex], [contenteditable="true"]):not([tabindex="-1"])';

const isArea = (name: string | undefined): name is Area => AREAS.some((a) => a === name);

const areaElement = (area: Area) =>
  [...document.querySelectorAll<HTMLElement>(`[data-area="${area}"]`)].find(isShown) ?? null;

const isShown = (element: Element) =>
  element.getClientRects().length > 0 && element.closest("[inert]") === null;

/** The area an element is in; the innermost one, as the bar is a part of the content. */
function areaOf(element: Element | null): Area | null {
  const name = element?.closest<HTMLElement>("[data-area]")?.dataset["area"];
  return isArea(name) ? name : null;
}

const dialogOpen = () =>
  document.querySelector(
    ":is([role=dialog], [role=alertdialog], [role=menu]):not([data-state=closed])",
  ) !== null;

/** The rows of a table, or the text of a query. */
const WORK = "canvas[tabindex], .cm-content";

/** What is in front in an area, without the tabs and buttons above it. */
const mainOf = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-area-main]") ?? root;

/** The rows or the text of what is in front are there to be focused, not only its buttons. */
export function workIsThere(): boolean {
  const root = areaElement("content");
  return root !== null && mainOf(root).querySelector(WORK) !== null;
}

/** Put the focus in an area: where it was, else where its work is done, else its first control. */
export function focusArea(area: Area): boolean {
  const root = areaElement(area);
  if (!root) return false;
  const before = lastIn.get(area);
  // What is in front comes before the tabs and buttons above it.
  const main = mainOf(root);
  const places = [
    // In the half with the focus, not the other one.
    before && before.isConnected && main.contains(before) ? before : null,
    root.querySelector<HTMLElement>("[data-area-start]"),
    main.querySelector<HTMLElement>(WORK),
    ...main.querySelectorAll<HTMLElement>(FOCUSABLE),
    ...root.querySelectorAll<HTMLElement>(FOCUSABLE),
  ];
  for (const place of places) {
    if (!place || !isShown(place) || (areaOf(place) !== area && place !== root)) continue;
    place.focus();
    if (document.activeElement === place) return true;
  }
  return false;
}

/**
 * F6 and ⇧F6 go from area to area. And the focus is never lost: when what had it goes away (a
 * closed tab, a dropped row), it goes to the area that was in.
 */
export function useFocusAreas() {
  const step = (back: boolean) => {
    if (dialogOpen()) return false;
    const present = AREAS.filter((a) => areaElement(a) !== null);
    let from = areaOf(document.activeElement);
    // An area with nothing to focus is passed over.
    for (let tries = 0; tries < present.length; tries++) {
      const next = nextArea(present, from, back);
      if (next === null) return false;
      if (focusArea(next)) return true;
      from = next;
    }
    return false;
  };
  useShortcut("app.nextArea", () => step(false));
  useShortcut("app.previousArea", () => step(true));

  useEffect(() => {
    let last: { element: HTMLElement; area: Area } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const remember = (e: FocusEvent) => {
      if (!(e.target instanceof HTMLElement)) return;
      const area = areaOf(e.target);
      // A menu or a small form floats outside of the areas: it belongs to the one before it.
      last = { element: e.target, area: area ?? last?.area ?? "content" };
      // Not the tabs: coming back means coming back to the work.
      const root = area && areaElement(area);
      if (root && mainOf(root).contains(e.target)) lastIn.set(area, e.target);
    };
    const lookAfter = (tries = 0) => {
      clearTimeout(timer);
      // What replaces it may take the focus itself: leave it the time.
      timer = setTimeout(() => {
        if (!last || last.element.isConnected || document.activeElement !== document.body) return;
        if (dialogOpen()) return;
        // A view that is still loading has nothing to focus yet.
        const root = areaElement(last.area);
        const has = (what: string) => root !== null && mainOf(root).querySelector(what) !== null;
        // The filter of a table is there before its rows are: a second for those.
        const loading = !has(FOCUSABLE) ? tries < 15 : !has(WORK) && tries < 6;
        if (root !== null && loading) lookAfter(tries + 1);
        else if (!focusArea(last.area)) focusArea("content");
      }, 150);
    };
    // Removing an element sends no event of its own in every browser, so the page is watched.
    const watcher = new MutationObserver(() => {
      if (last && !last.element.isConnected) lookAfter();
    });
    document.addEventListener("focusin", remember);
    watcher.observe(document.body, { childList: true, subtree: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener("focusin", remember);
      watcher.disconnect();
    };
  }, []);
}
