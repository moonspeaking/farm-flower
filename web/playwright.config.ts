import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: false,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4400",
    viewport: { width: 800, height: 600 },
    channel: "chrome",
    launchOptions: { args: ["--enable-unsafe-swiftshader", "--use-gl=angle"] },
  },
  webServer: {
    command: "npx vite --host 127.0.0.1 --port 4400 --strictPort",
    url: "http://127.0.0.1:4400",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
