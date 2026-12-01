import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * One origin (D24): in dev, Vite proxies the API paths to the Hono server, so the browser only ever
 * talks to one origin and there is no CORS. In production, Hono serves the built console itself.
 */
const API = process.env["API_URL"] ?? "http://localhost:4000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: API, changeOrigin: false },
      "/events": { target: API, changeOrigin: false },
      "/webhooks": { target: API, changeOrigin: false },
    },
  },
});
