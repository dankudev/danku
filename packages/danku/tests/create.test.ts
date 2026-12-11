import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import pkg from "../package.json" with { type: "json" };
import { CliError } from "../src/error.ts";
import { main } from "../src/index.ts";
import type { Run } from "../src/run.ts";

/** The app's scripts once @dankudev/sv has run and `vp create` converted them to Vite+. */
const APP_SCRIPTS = {
  dev: "vp dev",
  build: "vp build",
  prepare: "danku generate && svelte-kit sync",
  check:
    "danku generate && svelte-kit sync && vp check --deny-warnings && svelte-check --tsconfig ./tsconfig.json",
};

/** The imports `vp create svelte` leaves in apps/web/vite.config.ts (Vite+ 1.7 rewrites them). */
const VITE_CONFIG = `import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite-plus";
import { lazyPlugins } from "vite-plus";

export default defineConfig({ plugins: lazyPlugins(() => [sveltekit()]) });
`;

let dir: string;
let log: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "create-danku-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  // Silences and records console output; `restoreMocks` in vite.config.ts undoes it after each test.
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Runs `danku create` with `run` standing in for vp; returns the exit code and stderr. */
async function create(argv: string[], run: Run) {
  error.mockClear();
  const exitCode = await main(["create", ...argv], run);
  return { exitCode, stderr: error.mock.calls.flat().join("\n") };
}

async function writeJson(file: string, value: unknown) {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function readJson(file: string) {
  return JSON.parse(await readFile(file, "utf8"));
}

/** Writes the parts of a `vp create vite:monorepo` result that `main` adapts. */
async function writeTemplate(directory: string) {
  for (const path of ["apps/website", "packages/utils"]) {
    await mkdir(join(directory, path, "src"), { recursive: true });
    await writeFile(join(directory, path, "package.json"), "{}");
  }
  await writeJson(join(directory, "package.json"), {
    name: "my-app",
    scripts: {
      ready: "vp check && vp run -r test && vp run -r build",
      dev: "vp run website#dev",
    },
    engines: { node: ">=22.18.0", pnpm: ">=12" },
  });
  await mkdir(join(directory, ".vscode"));
  await writeJson(join(directory, ".vscode", "extensions.json"), {
    recommendations: ["VoidZero.vite-plus-extension-pack"],
  });
  await writeJson(join(directory, ".vscode", "settings.json"), {
    "npm.scriptRunner": "vp",
    "editor.formatOnSave": true,
    "editor.codeActionsOnSave": { "source.fixAll.oxc": "explicit" },
  });
  await writeFile(
    join(directory, "pnpm-workspace.yaml"),
    "packages:\n  - apps/*\nallowBuilds:\n  sharp: true\n  workerd: true\n",
  );
}

/** sv's devDependencies that `main` adapts: only apps/web's Drizzle add-on adds @types/node. */
const DEPENDENCIES: Record<string, Record<string, string>> = {
  web: { "@types/node": "^24", typescript: "^6.0.3", wrangler: "^4.97.0" },
  client: { typescript: "^6.0.3", wrangler: "^4.97.0" },
};

/** Writes the parts of a `vp create svelte` app that `main` adapts. */
async function writeApp(name: string) {
  const app = join(project(), "apps", name);
  await mkdir(join(app, "src", "lib"), { recursive: true });
  await mkdir(join(app, ".vscode"));
  await writeFile(join(app, "vite.config.ts"), VITE_CONFIG);
  await writeJson(join(app, "package.json"), {
    name,
    scripts: APP_SCRIPTS,
    imports: { "#lib/*": "./src/lib/*" },
    devDependencies: DEPENDENCIES[name],
  });
  await writeFile(join(app, ".gitignore"), "node_modules\n.wrangler\n");
  await writeFile(
    join(app, "wrangler.jsonc"),
    '{\n  "name": "web",\n  "compatibility_flags": ["nodejs_als"],\n}\n',
  );
  await writeJson(join(app, ".vscode", "extensions.json"), {
    recommendations: ["svelte.svelte-vscode", "bradlc.vscode-tailwindcss"],
  });
  await writeJson(join(app, ".vscode", "settings.json"), {
    "files.associations": { "*.css": "tailwindcss" },
    "editor.formatOnSave": false,
  });
  await writeFile(join(app, ".npmrc"), "engine-strict=true\n");
}

const project = () => join(dir, "my-app");
const app = (name = "web") => join(project(), "apps", name);

/**
 * Stands in for vp: `vite:monorepo` writes the template, `svelte` writes the app it names. The
 * hooks change a fixture afterwards, to imitate a newer vp or sv that generates something else.
 */
function fakeVp(hooks: { template?: () => Promise<void>; app?: () => Promise<void> } = {}) {
  const appsBeforeSvelte: string[][] = [];
  const run = vi.fn<Run>(async (_command, args) => {
    if (args[1] === "vite:monorepo") {
      await writeTemplate(project());
      await hooks.template?.();
    } else if (args[1]?.startsWith("svelte@")) {
      appsBeforeSvelte.push(await readdir(join(project(), "apps")));
      await writeApp(args[4]);
      await hooks.app?.();
    }
  });
  return { run, appsBeforeSvelte };
}

const MONOREPO = [
  "create",
  "vite:monorepo",
  "--no-interactive",
  "--directory",
  "my-app",
  "--git",
  "--editor",
  "vscode",
  "--no-hooks",
  "--package-manager",
  "pnpm",
];

const svelte = (app: string, addons: string[]) => [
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
];
// Each domain goes to the add-on, which serves the app there.
const WEB = svelte("web", [
  "drizzle=database:d1",
  "enhanced-img",
  "experimental=features:async,remoteFunctions",
  "mdsvex",
  "sveltekit-adapter=adapter:cloudflare+cfTarget:workers",
  "tailwindcss=plugins:typography,forms",
  `@dankudev/sv@${pkg.version}=spa:no+domain:example.com`,
]);
const client = (domain: string) =>
  svelte("client", [
    "experimental=features:async",
    "sveltekit-adapter=adapter:static",
    "tailwindcss=plugins:typography,forms",
    `@dankudev/sv@${pkg.version}=spa:yes+domain:${domain}`,
  ]);

test("creates the monorepo, adds and adapts the SvelteKit apps, and installs", async () => {
  // An existing empty folder is fine.
  await mkdir(project());
  const { run, appsBeforeSvelte } = fakeVp();

  expect(await create(["my-app", "example.com"], run)).toEqual({ exitCode: 0, stderr: "" });

  // apps/client on its default domain, in apps/web's zone.
  expect(run.mock.calls).toEqual([
    ["vp", MONOREPO, dir],
    ["vp", WEB, project()],
    ["vp", client("app.example.com"), project()],
    ["vp", ["install"], project()],
    ["vp", ["fmt"], project()],
  ]);
  // The sample packages are gone before the apps are added, apps/web first.
  expect(appsBeforeSvelte).toEqual([[], ["web"]]);
  expect(log).toHaveBeenLastCalledWith("Created my-app");

  // Root: no scripts, the Node engine set, other engines kept, no sample packages.
  expect(await readJson(join(project(), "package.json"))).toEqual({
    name: "my-app",
    engines: { node: ">=24.11.0", pnpm: ">=12" },
  });
  expect(await readdir(join(project(), "apps"))).toEqual(["client", "web"]);
  expect(await readdir(project())).not.toContain("packages");
  // engineStrict only: sv's drizzle add-on approves esbuild, in the real run.
  expect(await readFile(join(project(), "pnpm-workspace.yaml"), "utf8")).toBe(
    "packages:\n  - apps/*\nallowBuilds:\n  sharp: true\n  workerd: true\nengineStrict: true\n",
  );

  // Apps: apps/web's @types/node from the catalog; vp's Vite+ config, @dankudev/sv's scripts and
  // sv's wrangler.jsonc (which `danku generate` replaces) left as they are.
  expect(await readFile(join(app(), "vite.config.ts"), "utf8")).toBe(VITE_CONFIG);
  expect(await readJson(join(app(), "package.json"))).toEqual({
    name: "web",
    scripts: APP_SCRIPTS,
    imports: { "#lib/*": "./src/lib/*" },
    // typescript stays on sv's 6.x: svelte-kit sync needs its JS API.
    devDependencies: { "@types/node": "catalog:", typescript: "^6.0.3", wrangler: "^4.97.0" },
  });
  expect(await readJson(join(app("client"), "package.json"))).toMatchObject({
    devDependencies: DEPENDENCIES.client,
  });
  expect(await readFile(join(app(), "wrangler.jsonc"), "utf8")).toBe(
    '{\n  "name": "web",\n  "compatibility_flags": ["nodejs_als"],\n}\n',
  );

  // Editor settings: both apps' merged into the root (the root setting wins), lint fixes on every
  // save, the apps' .vscode removed.
  expect(await readJson(join(project(), ".vscode", "extensions.json"))).toEqual({
    recommendations: [
      "VoidZero.vite-plus-extension-pack",
      "svelte.svelte-vscode",
      "bradlc.vscode-tailwindcss",
    ],
  });
  expect(await readJson(join(project(), ".vscode", "settings.json"))).toEqual({
    "npm.scriptRunner": "vp",
    "editor.formatOnSave": true,
    "editor.codeActionsOnSave": { "source.fixAll.oxc": "always" },
    "files.associations": { "*.css": "tailwindcss" },
  });

  // Leftovers removed.
  for (const name of ["web", "client"]) {
    expect((await readdir(app(name))).sort()).toEqual([
      ".gitignore",
      "package.json",
      "src",
      "vite.config.ts",
      "wrangler.jsonc",
    ]);
  }
});

test("--client serves apps/client on a domain of its own", async () => {
  const { run } = fakeVp();

  expect(await create(["my-app", "example.com", "--client", "example.org"], run)).toEqual({
    exitCode: 0,
    stderr: "",
  });
  expect(run.mock.calls[2]).toEqual(["vp", client("example.org"), project()]);
});

test("bad arguments fail without running vp", async () => {
  const cases: [string[], string][] = [
    [[], "error: missing required argument 'project'"],
    [["my-app"], "error: missing required argument 'domain'"],
    [["my-app", "example.com", "extra"], "too many arguments"],
    ...["My-App", "my_app", "my app", "../app"].map((name): [string[], string] => [
      [name, "example.com"],
      `'${name}' is invalid for argument 'project'. Use lowercase letters, digits and dashes.`,
    ]),
    [["my-app", "example.com", "--force"], "unknown option '--force'"],
    ...["Example.com", "https://example.com", "example.com/", "example"].map(
      (domain): [string[], string] => [
        ["my-app", domain],
        `'${domain}' is invalid for argument 'domain'. Use a lowercase domain name, e.g. example.com.`,
      ],
    ),
    [
      ["my-app", "www.example.com"],
      "'www.example.com' is invalid for argument 'domain'. Use the domain itself, without www.",
    ],
    // The same rules for --client, which must be another domain.
    [
      ["my-app", "example.com", "--client", "Example.org"],
      "error: option '--client <domain>' argument 'Example.org' is invalid. Use a lowercase domain name, e.g. example.com.",
    ],
    [["my-app", "example.com", "--client"], "error: option '--client <domain>' argument missing"],
    [
      ["my-app", "example.com", "--client", "example.com"],
      "--client: example.com is apps/web's domain; give apps/client another one",
    ],
  ];
  const run = vi.fn<Run>();

  for (const [argv, message] of cases) {
    const { exitCode, stderr } = await create(argv, run);
    expect(exitCode).toBe(1);
    expect(stderr).toContain(message);
  }
  expect(run).not.toHaveBeenCalled();
});

test("a taken target fails without running vp", async () => {
  const cases: [() => Promise<void>, () => string][] = [
    [
      async () => {
        await mkdir(project());
        await writeFile(join(project(), "file.txt"), "");
      },
      () => `Directory ${project()} already exists and is not empty`,
    ],
    [
      () => rm(project(), { recursive: true }).then(() => writeFile(project(), "")),
      () => `${project()} already exists and is not a directory`,
    ],
  ];
  const run = vi.fn<Run>();

  for (const [take, message] of cases) {
    await take();
    expect(await create(["my-app", "example.com"], run)).toEqual({
      exitCode: 1,
      stderr: message(),
    });
  }
  expect(run).not.toHaveBeenCalled();
});

test("a failing vp step stops the run before installing", async () => {
  // The monorepo step fails, then (in a fresh folder) the SvelteKit step.
  for (const failing of ["vite:monorepo", "svelte@1.3.0"]) {
    await rm(project(), { recursive: true, force: true });
    const { run } = fakeVp();
    const fake = run.getMockImplementation()!;
    run.mockImplementation(async (command, args, cwd) => {
      if (args[1] === failing) throw new CliError(`vp create ${failing} exited with code 1`);
      await fake(command, args, cwd);
    });

    expect(await create(["my-app", "example.com"], run)).toEqual({
      exitCode: 1,
      stderr: `vp create ${failing} exited with code 1`,
    });
    expect(run.mock.calls.map(([, args]) => args[0])).not.toContain("install");
  }
});

test("output a newer vp or sv changed fails with the file and the text it expected", async () => {
  // A sample of app and template edits and deletes; every other edit is checked the same way.
  const cases: [Parameters<typeof fakeVp>[0], () => string][] = [
    [
      { template: () => rm(join(project(), "apps", "website"), { recursive: true }) },
      () => `${join(project(), "apps", "website")}: expected vp to generate it`,
    ],
    [
      {
        template: () =>
          writeFile(
            join(project(), "pnpm-workspace.yaml"),
            "packages:\n  - apps/*\nallowBuilds:\n  sharp: true\nengineStrict: true\n",
          ),
      },
      () => `${join(project(), "pnpm-workspace.yaml")}: expected no 'engineStrict'`,
    ],
    [
      // Runs after each app's svelte call.
      { app: () => rm(join(app(), ".npmrc"), { force: true }) },
      () => `${join(app(), ".npmrc")}: expected sv to generate it`,
    ],
  ];

  for (const [hooks, message] of cases) {
    await rm(project(), { recursive: true, force: true });
    const { run } = fakeVp(hooks);
    expect(await create(["my-app", "example.com"], run)).toEqual({
      exitCode: 1,
      stderr: message(),
    });
    expect(run.mock.calls.map(([, args]) => args[0])).not.toContain("install");
  }
});
