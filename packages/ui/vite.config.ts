import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Tests (jsdom unit tests and Storybook's browser tests) are configured in vitest.config.ts.
export default defineConfig({
  plugins: [react()],
});
