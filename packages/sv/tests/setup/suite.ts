import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { createSetupTest } from "sv/testing";
import vitePlus from "vite-plus/package.json" with { type: "json" };
import * as vitest from "vite-plus/test";

/** sv's test helper, given the Vitest that `vp test` runs. */
export const setupTest = createSetupTest(vitest);

/**
 * sv/testing's preAdd for a suite: each app as `danku create` starts it. sv/testing installs the
 * suite's workspace afterwards, with the @dankudev/danku the add-on adds from this repo, built, so
 * its `prepare` (`danku generate`) runs for real. `deployTs` is the workspace's danku/deploy.ts
 * before the first app, if any.
 */
export function preAdd(deployTs?: string) {
  return async ({ addonTestCase, cwd }: { addonTestCase: { variant: string }; cwd: string }) => {
    // The TypeScript app uses Vite+, like the apps `danku create` makes; the JavaScript one
    // doesn't.
    if (addonTestCase.variant.includes("ts")) {
      const file = resolve(cwd, "package.json");
      const app = JSON.parse(await readFile(file, "utf8"));
      app.devDependencies["vite-plus"] = vitePlus.version;
      await writeFile(file, JSON.stringify(app, null, 2));
    }
    const root = resolve(cwd, "..");
    const workspaceFile = resolve(root, "pnpm-workspace.yaml");
    const workspace = await readFile(workspaceFile, "utf8");
    if (workspace.includes("overrides:")) return;
    // The first app of this run (sv/testing rewrites the workspace file on every run): the
    // workspace's deploy.ts and vite.config.ts from an earlier run would otherwise survive.
    await rm(resolve(root, "danku"), { recursive: true, force: true });
    if (deployTs) {
      await mkdir(resolve(root, "danku"));
      await writeFile(resolve(root, "danku", "deploy.ts"), deployTs);
    }
    // As `vp create vite:monorepo` writes it.
    await writeFile(
      resolve(root, "vite.config.ts"),
      'import { defineConfig } from "vite-plus";\n\nexport default defineConfig({\n  fmt: {},\n});\n',
    );
    const danku = resolve(import.meta.dirname, "..", "..", "..", "danku")
      .split("\\")
      .join("/");
    await writeFile(
      workspaceFile,
      `${workspace}\noverrides:\n  "@dankudev/danku": "link:${danku}"\n`,
    );
  };
}
