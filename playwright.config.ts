import { defineConfig } from "@playwright/test";

const url = "http://127.0.0.1:1421";

export default defineConfig({
  testDir: "./tests",
  use: { baseURL: url, viewport: { width: 1440, height: 900 } },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 1421",
    url,
  },
});
