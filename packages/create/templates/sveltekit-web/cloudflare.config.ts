import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "my-app",
    compatibilityDate: "2026-12-01",
    domains: ["example.com"],
    env: {
      DB: bindings.d1({
        name: "my-app",
        // Made up, for local migrations. A deploy finds or creates the database by its name.
        id: process.env.CI ? undefined : "11111111-1111-4111-8111-111111111111",
      }),
    },
  },
});
