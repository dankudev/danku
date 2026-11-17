import { defineConfig } from "vite-plus";

const THREE_MINUTES = 3 * 60 * 1000;

export default defineConfig({
  pack: {
    // `sv add @dankudev` resolves to this package's root export; everything except `sv` (a peer)
    // is bundled.
    entry: { index: "src/index.ts" },
    // TypeScript 7 makes tsgo the default declaration generator.
    dts: true,
    // Written by hand in package.json, next to `./package.json`.
    exports: false,
  },
  run: {
    tasks: {
      // The tests install the add-on's @dankudev/danku from this repo and run its CLI.
      test: { command: "vp test", dependsOn: ["@dankudev/danku#build"] },
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    // sv/testing scaffolds real SvelteKit projects for every test case.
    testTimeout: THREE_MINUTES,
    hookTimeout: THREE_MINUTES,
    globalSetup: ["tests/setup/global.ts"],
    restoreMocks: true,
  },
});
