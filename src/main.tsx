import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "@/app/App";
import { SettingsEntry } from "@/app/SettingsEntry";
import { followConnectionsAcrossWindows } from "@/features/connections/useConnections";
import { startInputMode } from "@/lib/inputMode";
import { startScrollEdges } from "@/lib/scrollEdges";
import { syncSettingsAcrossWindows } from "@/lib/syncSettings";
import { startAppearance } from "@/lib/theme";
import "@/styles/globals.css";

async function start() {
  startScrollEdges();
  // `npm run dev` in a plain browser has no Rust backend: use the in-memory mock.
  if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
    const { installMockBackend } = await import("@/dev/mockBackend");
    installMockBackend();
  }

  const root = document.getElementById("root");
  if (!root) throw new Error("#root element missing in index.html");

  if (import.meta.env.DEV && window.location.pathname === "/gallery") {
    const { Gallery } = await import("@/dev/gallery/Gallery");
    const { keepApart } = await import("@/dev/gallery/options");
    await keepApart();
    startAppearance();
    createRoot(root).render(
      <StrictMode>
        <Gallery />
      </StrictMode>,
    );
    return;
  }

  startAppearance();
  startInputMode();
  // A change made in the settings window (or the app) reaches the other window at once.
  syncSettingsAcrossWindows();
  followConnectionsAcrossWindows();
  // The settings window is this same page, opened at `#settings`.
  const settings = window.location.hash === "#settings";

  createRoot(root).render(<StrictMode>{settings ? <SettingsEntry /> : <App />}</StrictMode>);
}

void start();
