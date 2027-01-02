/**
 * The demo on the website: the real UI over the mock backend, already connected, in an iframe of
 * the same origin. `?theme=light|dark` picks the look; the page around it can post
 * `{ type: "angkordb:theme", theme }` later. It posts `angkordb:ready` once there is something to see.
 */
import { installMockBackend } from "@/dev/mockBackend";
import { setStatementRunner } from "@/dev/mockQuery";
import { sleep } from "@/dev/mockSupport";
import { installDemoData } from "@/dev/demo/data";
import { DEMO_CONNECTIONS, demoHandlers, runDemoStatement } from "@/dev/demo/server";
import { WINDOWS } from "@/lib/platform";

// The buttons of a Mac window; on Windows the app draws its own.
if (WINDOWS) document.querySelector(".lights")?.remove();

const QUERY = `-- Which Buddhist temples are the busiest?
SELECT t.name, t.khmer_name, count(*) AS visits
FROM visits v
JOIN temples t ON t.id = v.temple_id
WHERE t.religion = 'Buddhist'
GROUP BY t.name, t.khmer_name
ORDER BY visits DESC
LIMIT 10;
`;

const params = new URLSearchParams(location.search);
const isTheme = (value: unknown): value is "light" | "dark" =>
  value === "light" || value === "dark";

async function start() {
  // The settings open in a window of their own, which shares what is stored.
  const settings = location.hash === "#settings";
  // Every visit starts the same. The stores read this as they load, so it goes first.
  for (const key of Object.keys(localStorage)) {
    if (!settings && key.startsWith("angkordb.")) localStorage.removeItem(key);
  }
  // Nothing here is worth keeping: never hold somebody on the website over an unsaved edit.
  window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation());
  installDemoData();
  setStatementRunner(runDemoStatement);
  installMockBackend({ connections: DEMO_CONNECTIONS, handlers: demoHandlers });

  const [
    { useAppearance },
    { useSessionStore },
    { useTabsStore },
    { useQueryViews },
    { isAvailable, runCommand },
  ] = await Promise.all([
    import("@/stores/appearance"),
    import("@/stores/session"),
    import("@/stores/tabs"),
    import("@/features/query/queryViews"),
    import("@/features/shortcuts/registry"),
  ]);
  const theme = params.get("theme");
  if (isTheme(theme)) useAppearance.getState().set({ mode: theme });
  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.origin !== location.origin) return;
    const data = event.data;
    if (typeof data !== "object" || data === null || !("type" in data) || !("theme" in data))
      return;
    if (data.type === "angkordb:theme" && isTheme(data.theme))
      useAppearance.getState().set({ mode: data.theme });
  });

  await import("@/main");
  const [first] = DEMO_CONNECTIONS;
  if (settings || !first) return;
  await useSessionStore.getState().connect(first);

  const tabs = useTabsStore.getState();
  tabs.openTable({ schema: "public", name: "passes", kind: "table" }, true);
  tabs.newQuery();
  const query = useTabsStore.getState().tabs.find((t) => t.kind === "query");
  if (query) useQueryViews.getState().update(query.id, { text: QUERY });
  // The editor is loaded on its own: run once it is there.
  for (let tries = 0; tries < 200 && !isAvailable("editor.run"); tries++) await sleep(25);
  runCommand("editor.run");
  await sleep(200);
  window.parent.postMessage({ type: "angkordb:ready" }, location.origin);
}

void start();
