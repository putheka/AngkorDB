import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import app from "./package.json" with { type: "json" };

/** The demo for the website (`npm run build:demo`): the UI with sample data, as static files. */
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  define: { __DEMO_VERSION__: JSON.stringify(app.version) },
  build: {
    outDir: "dist-demo",
    rolldownOptions: { input: fileURLToPath(new URL("./demo.html", import.meta.url)) },
  },
});
