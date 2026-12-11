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

/** The SvelteKit apps; inside a monorepo `vp create` places them under `apps/`. */
const WEB = "web";
const CLIENT = "client";

/**
 * `danku create`: a new repository with a Vite+ monorepo and two SvelteKit apps on Cloudflare
 * Workers: apps/web, server-rendered, served on `domain`, and apps/client, a single-page app, on
 * `client`. The arguments are already validated by the command line.
 */
export async function create(
  project: string,
  domain: string,
  client: string,
  run: Run,
): Promise<void> {
  // Inside an existing workspace, `vp create vite:monorepo` refuses before writing anything.
  const cwd = process.cwd();
  const directory = resolve(cwd, project);
  const web = join(directory, "apps", WEB);
  const apps = [web, join(directory, "apps", CLIENT)];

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

  // vp passes --no-install to sv, converts each app to Vite+, then installs and formats the
  // workspace. apps/web goes first: its domain's zone, which @dankudev/sv declares, is the one
  // apps/client's default domain (app.<domain>) is served in.
  const svelte = (app: string, addons: string[]) =>
    run(
      "vp",
      [
        "create",
        "svelte@1.3.0",
        "--no-interactive",
        "--",
        app,
        "--template",
        "minimal",
        "--types",
        "ts",
        "--no-download-check",
        "--add",
        ...addons,
      ],
      directory,
    );
  await svelte(WEB, [
    // Also approves wrangler's esbuild install script in the root pnpm-workspace.yaml.
    "drizzle=database:d1",
    "enhanced-img",
    "experimental=features:async,remoteFunctions",
    "mdsvex",
    "sveltekit-adapter=adapter:cloudflare+cfTarget:workers",
    "tailwindcss=plugins:typography,forms",
    // Every option, defaults too: sv asks for any other, even with --no-interactive, and without a
    // terminal to answer it quits without the app, while vp carries on.
    `@dankudev/sv@${pkg.version}=spa:no+domain:${domain}`,
  ]);
  // No server: no database, remote functions or Markdown pages.
  await svelte(CLIENT, [
    "experimental=features:async",
    "sveltekit-adapter=adapter:static",
    "tailwindcss=plugins:typography,forms",
    `@dankudev/sv@${pkg.version}=spa:yes+domain:${client}`,
  ]);

  // The workspace catalog pins `@types/node` (sv's drizzle add-on adds it to apps/web) for every
  // package. `typescript` stays on sv's 6.x: `svelte-kit sync` reads tsconfig through the
  // TypeScript JS API, which the catalog's TypeScript 7 does not provide yet.
  const webPackageFile = join(web, "package.json");
  const webPackage = await readJson<{ devDependencies: Record<string, string> }>(webPackageFile);
  webPackage.devDependencies["@types/node"] = "catalog:";
  await writeJson(webPackageFile, webPackage);

  // VS Code only reads .vscode in the opened folder, so each app's extension recommendations and
  // settings (sv's tailwindcss add-on writes both) move to the monorepo root (root settings win)
  // and the app's .vscode is removed.
  const rootVscode = join(directory, ".vscode");
  type Extensions = { recommendations: string[] };
  const extensionsFile = join(rootVscode, "extensions.json");
  const extensions = await readJson<Extensions>(extensionsFile);
  const settingsFile = join(rootVscode, "settings.json");
  const settings = await readJson<Record<string, unknown>>(settingsFile);
  for (const app of apps) {
    const appVscode = join(app, ".vscode");
    const appExtensions = await readJson<Extensions>(join(appVscode, "extensions.json"));
    extensions.recommendations = [
      ...new Set([...extensions.recommendations, ...appExtensions.recommendations]),
    ];
    const appSettings = await readJson<Record<string, unknown>>(join(appVscode, "settings.json"));
    for (const [key, value] of Object.entries(appSettings)) settings[key] ??= value;
    await rm(appVscode, { recursive: true });
  }
  await writeJson(extensionsFile, extensions);
  // Lint fixes on every save, autosave included, not only on Ctrl+S.
  settings["editor.codeActionsOnSave"] = {
    ...(settings["editor.codeActionsOnSave"] as object | undefined),
    "source.fixAll.oxc": "always",
  };
  await writeJson(settingsFile, settings);

  // Make `pnpm install` fail on a Node version outside `engines`: sv's engine-strict .npmrc does
  // nothing in a workspace package, so the setting moves to the root. Once vp or sv sets it there
  // themselves, a second key would make the YAML invalid.
  for (const app of apps) await removeGenerated(join(app, ".npmrc"), "sv");
  const workspaceFile = join(directory, "pnpm-workspace.yaml");
  const workspace = await readFile(workspaceFile, "utf8");
  if (workspace.includes("engineStrict")) {
    throw new CliError(`${workspaceFile}: expected no 'engineStrict'`);
  }
  await writeFile(workspaceFile, `${workspace.trimEnd()}\nengineStrict: true\n`);

  await run("vp", ["install"], directory);
  await run("vp", ["fmt"], directory);

  console.log(`Created ${project}`);
}
