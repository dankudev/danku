import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { add, type AddonMap, create, officialAddons } from "sv";
import vitePlus from "vite-plus/package.json" with { type: "json" };
import { expect } from "vite-plus/test";

import addonPkg from "../package.json" with { type: "json" };
import addon from "../src/index.ts";
import { setupTest } from "./setup/suite.ts";

// The add-ons `danku create` runs before this one; it replaces some of what they write.
const { drizzle, tailwindcss, "sveltekit-adapter": sveltekitAdapter } = officialAddons;

const { test, testCases } = setupTest(
  { sveltekitAdapter, drizzle, tailwindcss, addon },
  {
    kinds: [
      {
        type: "cloudflare",
        options: {
          "sveltekit-adapter": { adapter: "cloudflare", cfTarget: "workers" },
          drizzle: { database: "d1" },
          tailwindcss: { plugins: ["typography", "forms"] },
          [addon.id]: {},
        },
      },
      {
        type: "domain",
        options: {
          "sveltekit-adapter": { adapter: "cloudflare", cfTarget: "workers" },
          drizzle: { database: "d1" },
          tailwindcss: { plugins: ["typography", "forms"] },
          [addon.id]: { domain: "example.com" },
        },
      },
    ],
    // One app with a domain: two apps can't declare the same zone.
    filter: ({ kind, variant }) =>
      kind.type === "domain" ? variant === "kit-ts" : variant.includes("kit"),
    browser: false,
    // sv/testing installs the test workspace afterwards: the @dankudev/danku the add-on adds
    // comes from this repo, built, so its `prepare` (`danku generate`) runs for real.
    preAdd: async ({ addonTestCase, cwd }) => {
      // The TypeScript app without a domain uses Vite+, like the apps `danku create` makes; the
      // others don't.
      if (addonTestCase.kind.type === "cloudflare" && addonTestCase.variant.includes("ts")) {
        const file = resolve(cwd, "package.json");
        const app = JSON.parse(await readFile(file, "utf8"));
        app.devDependencies["vite-plus"] = vitePlus.version;
        await writeFile(file, JSON.stringify(app, null, 2));
      }
      const workspaceFile = resolve(cwd, "..", "pnpm-workspace.yaml");
      const workspace = await readFile(workspaceFile, "utf8");
      if (workspace.includes("overrides:")) return;
      // The first app of this run (sv/testing rewrites the workspace file on every run): the
      // workspace's deploy.ts and vite.config.ts from an earlier run would otherwise survive.
      await rm(resolve(cwd, "..", "danku"), { recursive: true, force: true });
      // As `vp create vite:monorepo` writes it.
      await writeFile(
        resolve(cwd, "..", "vite.config.ts"),
        'import { defineConfig } from "vite-plus";\n\nexport default defineConfig({\n  fmt: {},\n});\n',
      );
      const danku = resolve(import.meta.dirname, "..", "..", "danku")
        .split("\\")
        .join("/");
      await writeFile(
        workspaceFile,
        `${workspace}\noverrides:\n  "@dankudev/danku": "link:${danku}"\n`,
      );
    },
  },
);

test.concurrent.for(testCases)("@dankudev/sv $kind.type $variant", async (testCase, ctx) => {
  const cwd = ctx.cwd(testCase);
  const ts = testCase.variant.includes("ts");
  const vitePlusApp = testCase.kind.type === "cloudflare" && ts;
  const pkg = JSON.parse(await readFile(resolve(cwd, "package.json"), "utf8"));

  // Iconify's Tailwind plugin, appended after Tailwind's own lines, all in double quotes, with no
  // icon set: the app adds the ones it uses.
  expect(pkg.devDependencies).toMatchObject({
    "@iconify/tailwind4": "^1.2.3",
    "@sveltejs/adapter-cloudflare": expect.any(String),
  });
  expect(pkg.devDependencies).not.toHaveProperty(["@iconify-json/ph"]);
  const stylesheet = await readFile(resolve(cwd, "src/routes/layout.css"), "utf8");
  expect(stylesheet).toBe(
    '@import "tailwindcss";\n@plugin "@tailwindcss/forms";\n@plugin "@tailwindcss/typography";\n@plugin "@iconify/tailwind4";\n',
  );

  // `danku generate` after an install and before type checking; dev and preview as sv writes them.
  // Only the Vite+ app's check runs `vp check`.
  const ext = ts ? "ts" : "js";
  const config = `src/lib/server/db/config.${ext}`;
  expect(pkg.scripts).toMatchObject({
    dev: "vite dev",
    build: "vite build",
    preview: "wrangler dev .svelte-kit/cloudflare/_worker.js --port 4173",
    prepare: "danku generate && svelte-kit sync",
    check: `danku generate && svelte-kit sync && drizzle-kit check --config ${config} && ${vitePlusApp ? "vp check --deny-warnings && " : ""}svelte-check --tsconfig ./${ts ? "tsconfig" : "jsconfig"}.json`,
    "migrations:add": `drizzle-kit generate --config ${config}`,
    "migrations:apply": "wrangler d1 migrations apply DB --local",
  });
  for (const script of ["gen", "db:push", "db:generate", "db:migrate", "db:studio"]) {
    expect(pkg.scripts).not.toHaveProperty(script);
  }

  // Drizzle only writes and checks migrations, offline, next to the schema; wrangler applies them.
  expect(await readFile(resolve(cwd, config), "utf8"))
    .toBe(`import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/lib/server/db/schema.${ext}",
  out: "./src/lib/server/db/migrations",
});
`);
  // sv's example table stays: the linter rejects an empty file, and it shows the syntax.
  expect(await readFile(resolve(cwd, `src/lib/server/db/schema.${ext}`), "utf8")).toContain(
    "sqliteTable('task'",
  );
  for (const file of [`drizzle.config.${ext}`, ".env", ".env.example"]) {
    expect(existsSync(resolve(cwd, file))).toBe(false);
  }
  const typeConfig = await readFile(resolve(cwd, `${ts ? "tsconfig" : "jsconfig"}.json`), "utf8");
  expect(JSON.parse(typeConfig).include).not.toContain(`drizzle.config.${ext}`);
  expect(await readFile(resolve(cwd, ".gitignore"), "utf8")).toContain(
    "\n# Generated by danku from danku/deploy.ts\nwrangler.jsonc\nworker-configuration.d.ts\n",
  );

  // sv/testing puts every test app in one workspace, so all share its root's deploy.ts, each
  // declared once with its own database: the first app's is "db". Only the app given a domain
  // is served on it.
  const app = basename(cwd);
  const deployTs = await readFile(resolve(cwd, "..", "danku", "deploy.ts"), "utf8");
  expect(deployTs).toContain(
    'import { D1, Worker, Zone } from "@dankudev/danku/deploy/cloudflare";',
  );
  // Each Worker's declaration, up to its closing `});`.
  const workers = deployTs
    .split("new Worker(")
    .filter((it) => it.startsWith(`"${app}", {`))
    .map((it) => it.slice(0, it.indexOf("});")));
  expect(workers).toHaveLength(1);
  expect(workers[0]).toContain(`migrations: "${app}/src/lib/server/db/migrations"`);
  // The zone is declared on its own, before the Worker that uses it.
  if (testCase.kind.type === "domain") {
    expect(deployTs).toContain(`const zone = new Zone("example.com");\n\nnew Worker("${app}", {`);
    expect(workers[0]).toMatch(/\n\s+zone,\n/);
  } else expect(workers[0]).not.toContain("zone");
  expect(deployTs).toContain('new D1("db"');
  // danku generate, run by `prepare`, points wrangler at the migrations and the domain.
  const wrangler = await readFile(resolve(cwd, "wrangler.jsonc"), "utf8");
  const { d1_databases, routes } = JSON.parse(wrangler.slice(wrangler.indexOf("\n")));
  expect(d1_databases).toEqual([
    {
      binding: "DB",
      database_name: expect.any(String),
      migrations_dir: "src/lib/server/db/migrations",
    },
  ]);
  expect(routes).toEqual(
    testCase.kind.type === "domain" ? [{ pattern: "example.com", custom_domain: true }] : undefined,
  );

  // Kit gets the app's address from deploy.ts for prerendered pages, and root-relative assets.
  const viteConfig = await readFile(resolve(cwd, `vite.config.${ext}`), "utf8");
  expect(viteConfig).toContain("import { origin } from '@dankudev/danku/vite';");
  expect(viteConfig).toContain(
    "\n// Where a build is served: in CI, the domain in danku/deploy.ts; locally, preview's localhost:4173.\nconst appOrigin = await origin(import.meta.dirname);\n",
  );
  expect(viteConfig).toContain("paths: { origin: appOrigin, relative: false }");

  // SEO: every page is prerendered, typed to return its title and description, which the layout
  // requires and puts in its head. URLs in it, and robots.txt's sitemap, need a domain.
  const domain = testCase.kind.type === "domain";
  expect(await readFile(resolve(cwd, `src/routes/+layout.${ext}`), "utf8")).toContain(
    "\nexport const prerender = true;\n",
  );
  expect(await readFile(resolve(cwd, "src/app.d.ts"), "utf8")).toMatch(
    /interface PageData \{\s+title: string;\s+description: string;?\s+\}/,
  );
  const home = await readFile(resolve(cwd, `src/routes/+page.${ext}`), "utf8");
  expect(home).toContain(
    ts ? "export const load: PageLoad = () => ({" : "export const load = () => ({",
  );
  expect(home).toContain('title: "Welcome to SvelteKit",');
  const layout = await readFile(resolve(cwd, "src/routes/+layout.svelte"), "utf8");
  expect(layout).toContain(
    "if ((dev || building) && !page.error && !(page.data.title && page.data.description)) {",
  );
  for (const tag of [
    "<title>{page.data.title}</title>",
    '<meta name="description" content={page.data.description} />',
    '<meta property="og:title" content={page.data.title} />',
  ]) {
    expect(layout).toContain(tag);
  }
  expect(layout.includes('rel="canonical"')).toBe(domain);
  // Commented out: the build fails on a link to a missing static/og.png.
  expect(layout.includes('<!-- <meta property="og:image"')).toBe(domain);
  expect(existsSync(resolve(cwd, "static/robots.txt"))).toBe(!domain);
  for (const route of ["robots.txt", "sitemap.xml"]) {
    const file = resolve(cwd, `src/routes/${route}/+server.${ext}`);
    expect(existsSync(file)).toBe(domain);
    if (domain)
      expect(await readFile(file, "utf8")).toContain("\nexport const prerender = true;\n");
  }
  // The root's formatter config, which only the Vite+ app edits: .svelte files formatted, imports
  // sorted, and drizzle-kit's own files left as it writes them.
  const formatConfig = await readFile(resolve(cwd, "..", "vite.config.ts"), "utf8");
  if (!vitePlusApp) expect(formatConfig).not.toContain(app);
  else
    expect(formatConfig).toBe(`import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    svelte: {},
    sortImports: true,
    ignorePatterns: ["${app}/src/lib/server/db/migrations/meta/**"]
  }
});
`);
  const rootPkg = JSON.parse(await readFile(resolve(cwd, "..", "package.json"), "utf8"));
  expect(rootPkg.devDependencies).toMatchObject({ "@dankudev/danku": addonPkg.version });
  expect(pkg.devDependencies).toMatchObject({ "@dankudev/danku": addonPkg.version });

  // No barrel file, so no bare `#lib` import.
  expect(existsSync(resolve(cwd, `src/lib/index.${ts ? "ts" : "js"}`))).toBe(false);
  expect(pkg.imports?.["#lib"]).toBeUndefined();
});

test("without the Cloudflare adapter or Drizzle on D1, the add-on cancels", async () => {
  // sv's cancel() only warns and `sv create` still succeeds, so the reason is checked here.
  const cases: { addons: AddonMap; reason: string }[] = [
    {
      addons: { drizzle, tailwindcss, addon },
      reason: "Requires @sveltejs/adapter-cloudflare: add sveltekit-adapter=adapter:cloudflare",
    },
    {
      addons: { sveltekitAdapter, tailwindcss, addon },
      reason: "Requires Drizzle on Cloudflare D1: add drizzle=database:d1",
    },
  ];
  for (const { addons, reason } of cases) {
    const cwd = await mkdtemp(join(tmpdir(), "dankudev-sv-"));
    create({ cwd, name: "app", template: "minimal", types: "typescript" });
    const { status } = await add({
      cwd,
      addons,
      options: {
        "sveltekit-adapter": { adapter: "cloudflare", cfTarget: "workers" },
        drizzle: { database: "d1" },
        [addon.id]: {},
      },
      packageManager: "pnpm",
    });
    expect(status[addon.id]).toEqual([reason]);
    // Canceled before its first edit.
    expect(existsSync(resolve(cwd, "danku"))).toBe(false);
    await rm(cwd, { recursive: true, force: true });
  }
});
