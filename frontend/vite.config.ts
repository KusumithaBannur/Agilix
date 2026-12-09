/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    // In development, requests to /api go to the backend. The browser only ever talks to
    // the Vite server, so it is one origin and the backend needs no CORS settings.
    proxy: {
      "/api": "http://localhost:3000",
    },
  },
  test: {
    // A simulated browser (document, window) for component tests.
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
  },
});