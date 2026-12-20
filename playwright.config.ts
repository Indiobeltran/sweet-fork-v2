import { defineConfig } from "@playwright/test";

// UI checks for the v4 inquiry wizard (/start-order). They run against a local `next dev` server
// with the v4 flag on, a local mock of the public menu tables, and dummy keys. Every submit is
// intercepted in the test with page.route, so nothing is ever sent to a real backend.
const PORT = Number(process.env.E2E_PORT ?? 3210);
const MOCK_SUPABASE_PORT = Number(process.env.E2E_MOCK_SUPABASE_PORT ?? 54398);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "off",
    deviceScaleFactor: 1,
  },
  projects: [
    {
      name: "phone-390",
      use: {
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
    {
      name: "desktop-1280",
      use: {
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
  webServer: [
    {
      command: "node e2e/fixtures/mock-supabase.mjs",
      url: `http://127.0.0.1:${MOCK_SUPABASE_PORT}/rest/v1/products`,
      env: { MOCK_SUPABASE_PORT: String(MOCK_SUPABASE_PORT) },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: `npx next dev -p ${PORT}`,
      url: `${baseURL}/start-order`,
      env: {
        NEXT_PUBLIC_INQUIRY_WIZARD_V4: "true",
        NEXT_PUBLIC_INQUIRY_DESCRIBE_ENABLED: "true",
        NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${MOCK_SUPABASE_PORT}`,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_e2e_dummy",
        SUPABASE_SECRET_KEY: "sb_secret_e2e_dummy",
        NEXT_TELEMETRY_DISABLED: "1",
      },
      reuseExistingServer: false,
      timeout: 240_000,
    },
  ],
});
