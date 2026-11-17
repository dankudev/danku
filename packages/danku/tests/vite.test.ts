import { join } from "node:path";

import { afterEach, expect, test, vi } from "vite-plus/test";

import { CliError } from "../src/error.ts";
import { origin } from "../src/vite.ts";
import { acme, cleanUp, project } from "./project.ts";

afterEach(cleanUp);

test("origin() is where a build of the app is served, from the app's own folder", async () => {
  const dir = await project(
    acme(`const zone = new Zone("acme.dev");
new Worker("web", { app: "apps/web", zone });
new Worker("admin", { app: "apps/admin", zone, subdomain: "admin" });
new Worker("docs", { app: "apps/docs" });`),
  );

  // CI builds production: the Worker's zone. Called from the repo root, as a tool loading an
  // app's vite.config.ts might be; each call loads deploy.ts again in this one process, as Vite
  // does when it reloads its config.
  vi.stubEnv("CI", "true");
  expect(await origin(join(dir, "apps/web"))).toBe("https://acme.dev");
  expect(await origin(join(dir, "apps/admin"))).toBe("https://admin.acme.dev");
  // Without a zone, Kit keeps its own defaults.
  expect(await origin(join(dir, "apps/docs"))).toBeUndefined();

  // Built anywhere else, the app is previewed locally.
  vi.stubEnv("CI", "");
  expect(await origin(join(dir, "apps/web"))).toBe("http://localhost:4173");

  await expect(origin(join(dir, "apps/blog"))).rejects.toStrictEqual(
    new CliError("danku/deploy.ts declares no Worker for apps/blog"),
  );
});
