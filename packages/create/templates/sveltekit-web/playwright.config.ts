import { defineConfig } from "@playwright/test";

export default defineConfig({
  webServer: {
    // Not cached, so that a deploy never reuses this build.
    command: "vp run --no-cache build && vp run preview",
    port: 4173,
    // Builds for localhost in CI too: with the real domain, SvelteKit rejects the tests' forms.
    env: { CI: "" },
  },
  testMatch: "**/*.e2e.{ts,js}",
});
