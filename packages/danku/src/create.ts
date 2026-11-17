import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import pkg from "../package.json" with { type: "json" };
import { CliError } from "./error.ts";
import type { Run } from "./run.ts";

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, "utf8")) as T;
}

/** Writes 2-space JSON with a trailing newline, as the templates do. */
async function writeJson(file: string, value: unknown): Promise<void> {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * Deletes a file or folder `tool` generates. Not forced: when a newer `tool` no longer generates it,
 * this fails loudly instead of silently doing nothing.
 */
async function removeGenerated(path: string, tool: string): Promise<void> {
  await rm(path, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw new CliError(`${path}: expected ${tool} to generate it`);
    throw error;
  });
}

/** The SvelteKit app; inside a monorepo `vp create` places it under `apps/`. */
const APP_NAME = "web";

/**
 * `danku create`: a new repository with a Vite+ monorepo and a SvelteKit app on Cloudflare Workers,
 * served on `domain` if given. The arguments are already validated by the command line.
 */
export async function create(
  project: string,
  preset: string,
  domain: string | undefined,
  run: Run,
): Promise<void> {
  // Inside an existing workspace, `vp create vite:monorepo` refuses before writing anything.
  const cwd = process.cwd();
  const directory = resolve(cwd, project);
  const app = join(directory, "apps", APP_NAME);

  const entries = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    if (error.code === "ENOTDIR") {
      throw new CliError(`${directory} already exists and is not a directory`);
    }
    throw error;
  });
  if (entries.length > 0) {
    throw new CliError(`Directory ${directory} already exists and is not empty`);
  }

  await run(
    "vp",
    [
      "create",
      "vite:monorepo",
      "--no-interactive",
      "--directory",
      project,
      "--git",
      "--editor",
      "vscode",
      "--no-hooks",
      "--package-manager",
      "pnpm",
    ],
    cwd,
  );

  // Remove the sample packages; danku adds its own apps instead. The whole `packages` folder goes:
  // git doesn't track empty folders, so a clone wouldn't have it anyway, and the workspace glob
  // still picks up packages added later.
  for (const path of ["apps/website", "packages"])
    await removeGenerated(join(directory, path), "vp");
  const rootPackageFile = join(directory, "package.json");
  const rootPackage = await readJson<{
    scripts?: Record<string, string>;
    engines?: Record<string, string>;
  }>(rootPackageFile);
  delete rootPackage.scripts;
  // Node 24 LTS from the first release Vitest 5 runs on.
  rootPackage.engines = { ...rootPackage.engines, node: ">=24.11.0" };
  await writeJson(rootPackageFile, rootPackage);

  // vp passes --no-install to sv, converts the app to Vite+, then installs and formats the workspace.
  await run(
    "vp",
    [
      "create",
      "svelte@1.3.0",
      "--no-interactive",
      "--",
      APP_NAME,
      "--template",
      "minimal",
      "--types",
      "ts",
      "--no-download-check",
      "--add",
      // Also approves wrangler's esbuild install script in the root pnpm-workspace.yaml.
      "drizzle=database:d1",
      "enhanced-img",
      "experimental=features:async,remoteFunctions",
      "mdsvex",
      "sveltekit-adapter=adapter:cloudflare+cfTarget:workers",
      "tailwindcss=plugins:typography,forms",
      `@dankudev/sv@${pkg.version}${domain ? `=domain:${domain}` : ""}`,
    ],
    directory,
  );

  // The workspace catalog pins `@types/node` (sv's drizzle add-on adds it) for every package.
  // `typescript` stays on sv's 6.x: `svelte-kit sync` reads tsconfig through the TypeScript JS
  // API, which the catalog's TypeScript 7 does not provide yet.
  const appPackageFile = join(app, "package.json");
  const appPackage = await readJson<{ devDependencies: Record<string, string> }>(appPackageFile);
  appPackage.devDependencies["@types/node"] = "catalog:";
  await writeJson(appPackageFile, appPackage);

  // VS Code only reads .vscode in the opened folder, so the app's extension recommendations and
  // settings (sv's tailwindcss add-on writes both) move to the monorepo root (root settings win)
  // and the app's .vscode is removed.
  const rootVscode = join(directory, ".vscode");
  const appVscode = join(app, ".vscode");
  type Extensions = { recommendations: string[] };
  const extensionsFile = join(rootVscode, "extensions.json");
  const extensions = await readJson<Extensions>(extensionsFile);
  const appExtensions = await readJson<Extensions>(join(appVscode, "extensions.json"));
  extensions.recommendations = [
    ...new Set([...extensions.recommendations, ...appExtensions.recommendations]),
  ];
  await writeJson(extensionsFile, extensions);
  const settingsFile = join(rootVscode, "settings.json");
  const settings = await readJson<Record<string, unknown>>(settingsFile);
  const appSettings = await readJson<Record<string, unknown>>(join(appVscode, "settings.json"));
  for (const [key, value] of Object.entries(appSettings)) settings[key] ??= value;
  // Lint fixes on every save, autosave included, not only on Ctrl+S.
  settings["editor.codeActionsOnSave"] = {
    ...(settings["editor.codeActionsOnSave"] as object | undefined),
    "source.fixAll.oxc": "always",
  };
  await writeJson(settingsFile, settings);
  await rm(appVscode, { recursive: true });

  // Make `pnpm install` fail on a Node version outside `engines`: sv's engine-strict .npmrc does
  // nothing in a workspace package, so the setting moves to the root. Once vp or sv sets it there
  // themselves, a second key would make the YAML invalid.
  await removeGenerated(join(app, ".npmrc"), "sv");
  const workspaceFile = join(directory, "pnpm-workspace.yaml");
  const workspace = await readFile(workspaceFile, "utf8");
  if (workspace.includes("engineStrict")) {
    throw new CliError(`${workspaceFile}: expected no 'engineStrict'`);
  }
  await writeFile(workspaceFile, `${workspace.trimEnd()}\nengineStrict: true\n`);

  await run("vp", ["install"], directory);
  await run("vp", ["fmt"], directory);

  // Both presets create the same base project for now; their add-ons come in later steps.
  console.log(`Created ${project} with the ${preset} preset`);
}
