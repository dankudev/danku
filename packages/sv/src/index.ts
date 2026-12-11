import { readFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";

import { fileExists, pnpm, svelteConfig, transforms } from "@sveltejs/sv-utils";
import { defineAddon, defineAddonOptions } from "sv";

import pkg from "../package.json" with { type: "json" };

export default defineAddon({
  id: "@dankudev/sv",
  shortDescription: "SvelteKit on Cloudflare Workers, the danku way",
  homepage: "https://github.com/dankudev/danku/tree/main/packages/sv#readme",
  options: defineAddonOptions()
    .add("spa", {
      question:
        "A single-page app: files only (adapter-static), rendered in the browser? Otherwise server-rendered (adapter-cloudflare)",
      type: "boolean",
      default: false,
    })
    .add("domain", {
      question: "The app's domain, e.g. example.com, or a subdomain such as app.example.com",
      type: "string",
      default: "",
      placeholder: "example.com",
      // Only sv's prompt validates; run() cancels on a missing domain given any other way.
      validate: (value) => (value ? undefined : "Enter the app's domain"),
    })
    .build(),

  setup: ({ isKit, unsupported, dependsOn, runsAfter, dependencyVersion }) => {
    if (!isKit) unsupported("Requires SvelteKit");
    runsAfter("sveltekit-adapter");
    runsAfter("drizzle");
    runsAfter("tailwindcss");
    if (!dependencyVersion("tailwindcss")) dependsOn("tailwindcss");
  },

  run: ({
    sv,
    file,
    cwd,
    directory,
    language,
    packageManager,
    dependencyVersion,
    cancel,
    options,
  }) => {
    // A SPA is built with adapter-static and has no server code: no database, no Worker types, and
    // no SEO, as nothing is rendered before its JavaScript runs.
    const { spa, domain } = options;
    if (spa && !dependencyVersion("@sveltejs/adapter-static")) {
      return cancel("Requires @sveltejs/adapter-static: add sveltekit-adapter=adapter:static");
    }
    if (!spa && !dependencyVersion("@sveltejs/adapter-cloudflare")) {
      return cancel(
        "Requires @sveltejs/adapter-cloudflare: add sveltekit-adapter=adapter:cloudflare",
      );
    }
    const db = `${directory.lib}/server/db/index.${language}`;
    if (
      !spa &&
      (!fileExists(cwd, db) || !readFileSync(resolve(cwd, db), "utf8").includes("drizzle-orm/d1"))
    ) {
      return cancel("Requires Drizzle on Cloudflare D1: add drizzle=database:d1");
    }
    if (!domain) return cancel("Requires the app's domain: add @dankudev/sv=domain:example.com");

    // The add-on runs on a new app and rewrites what sv generated there; anything else means sv
    // changed, so it stops before its first edit (sv writes each edit right away).
    const { scripts, imports } = JSON.parse(readFileSync(resolve(cwd, file.package), "utf8"));
    // sv's Cloudflare adapter adds these.
    if (!spa && !scripts?.build?.startsWith("wrangler types --check && ")) {
      throw new Error(
        `${file.package}: expected a build script starting with "wrangler types --check && "`,
      );
    }
    if (!spa && scripts.gen !== "wrangler types") {
      throw new Error(`${file.package}: expected the gen script "wrangler types"`);
    }
    if (imports?.["#lib"] !== `./${directory.lib}/index.js`) {
      throw new Error(
        `${file.package}: expected "#lib" in imports to be "./${directory.lib}/index.js"`,
      );
    }
    const barrel = `${directory.lib}/index.${language}`;
    if (
      !fileExists(cwd, barrel) ||
      readFileSync(resolve(cwd, barrel), "utf8")
        .replace(/^\s*\/\/.*$/gm, "")
        .trim() !== ""
    ) {
      throw new Error(`${barrel}: expected sv's comment-only barrel file`);
    }
    // Drizzle's: a config that reaches the remote database over HTTP, the credentials it needs and
    // scripts that use them. danku applies migrations with wrangler instead, locally and on deploy.
    const drizzleConfig = `drizzle.config.${language}`;
    const drizzleScripts = {
      "db:push": "drizzle-kit push",
      "db:generate": "drizzle-kit generate",
      "db:migrate": "drizzle-kit migrate",
      "db:studio": "drizzle-kit studio",
    };
    const typeConfig = `${language === "ts" ? "tsconfig" : "jsconfig"}.json`;
    if (!spa) {
      if (
        !fileExists(cwd, drizzleConfig) ||
        !readFileSync(resolve(cwd, drizzleConfig), "utf8").includes("d1-http")
      ) {
        throw new Error(`${drizzleConfig}: expected sv's config for Cloudflare D1 over HTTP`);
      }
      const credentials =
        '# Cloudflare D1\nCLOUDFLARE_ACCOUNT_ID=""\nCLOUDFLARE_DATABASE_ID=""\nCLOUDFLARE_D1_TOKEN=""\n';
      for (const env of [".env", ".env.example"]) {
        if (!fileExists(cwd, env) || readFileSync(resolve(cwd, env), "utf8") !== credentials) {
          throw new Error(`${env}: expected only sv's Cloudflare D1 credentials`);
        }
      }
      for (const [name, command] of Object.entries(drizzleScripts)) {
        if (scripts[name] !== command) {
          throw new Error(`${file.package}: expected the ${name} script "${command}"`);
        }
      }
      if (
        !fileExists(cwd, typeConfig) ||
        !JSON.parse(readFileSync(resolve(cwd, typeConfig), "utf8")).include?.includes(drizzleConfig)
      ) {
        throw new Error(`${typeConfig}: expected "${drizzleConfig}" in include`);
      }
    }
    // danku/deploy.ts sits in the repo root: the monorepo's, or the app's own folder without one.
    const root = dirname(file.findUp("pnpm-workspace.yaml"));
    const app = relative(resolve(cwd, root), cwd).split(sep).join("/") || ".";
    // Vite+ reads its formatter settings from the repo root's config only.
    const vitePlus = dependencyVersion("vite-plus") !== undefined;
    const formatConfig = root === "." ? file.viteConfig : join(root, "vite.config.ts");
    if (vitePlus && !fileExists(cwd, formatConfig)) {
      throw new Error(`${formatConfig}: expected the Vite+ config of the repo`);
    }
    // The app is served in the zone deploy.ts declares for its domain, or for a parent domain of it
    // (the longest, should zones nest) on a subdomain; otherwise in a new zone for its domain. Each
    // zone is a variable named after its domain in camelCase (my-site.co.uk is mySiteCoUk), after
    // `zone` when that starts with a digit (1password.com is zone1passwordCom).
    const deployTs = join(root, "danku", "deploy.ts");
    const declared = fileExists(cwd, deployTs) ? readFileSync(resolve(cwd, deployTs), "utf8") : "";
    const zone = [...declared.matchAll(/(?:\bconst (\w+) = )?new Zone\((["'])(.+?)\2\)/g)]
      .map(([, name, , it]) => ({ name, domain: it }))
      .filter((it) => domain === it.domain || domain.endsWith(`.${it.domain}`))
      .sort((a, b) => b.domain.length - a.domain.length)[0];
    const camel = (zone?.domain ?? domain)
      .split(/[.-]+/)
      .map((part, i) => (i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
      .join("");
    const zoneName = zone?.name ?? (/^\d/.test(camel) ? `zone${camel}` : camel);
    if (zone && !zone.name) {
      throw new Error(
        `${deployTs}: declare the zone ${zone.domain} as a variable, e.g. \`const ${zoneName} = new Zone("${zone.domain}")\`, for this app's Worker to use`,
      );
    }
    // Two domains can give one name: a-b.com and a.b.com are both aBCom.
    if (!zone && new RegExp(`\\b${zoneName}\\b`).test(declared)) {
      throw new Error(
        `${deployTs} already uses the name ${zoneName}; declare the zone ${domain} under another one, and this app's Worker, yourself`,
      );
    }
    const subdomain =
      zone && zone.domain !== domain ? domain.slice(0, -zone.domain.length - 1) : undefined;
    const routes = directory.kitRoutes;
    const layout = `${routes}/+layout.svelte`;
    if (
      !spa &&
      (!fileExists(cwd, layout) ||
        !readFileSync(resolve(cwd, layout), "utf8").includes("<svelte:head>"))
    ) {
      throw new Error(`${layout}: expected sv's layout with a <svelte:head>`);
    }
    for (const it of [`${routes}/+layout.${language}`, `${routes}/+page.${language}`]) {
      if (fileExists(cwd, it)) throw new Error(`${it}: expected no such file, as sv writes none`);
    }
    const robots = "static/robots.txt";
    if (!fileExists(cwd, robots)) throw new Error(`${robots}: expected sv's file`);

    // The plugin only; each icon set is its own package, so the app installs the ones it uses.
    sv.devDependency("@iconify/tailwind4", "^1.2.3");
    sv.file(
      file.stylesheet,
      transforms.css(({ ast, css }) => {
        // Double quotes, as everywhere else: sv's tailwindcss add-on writes single ones, which the
        // formatter only changes in `@import`.
        for (const node of ast.children) {
          if (node.type === "Atrule") node.prelude = node.prelude.replace(/^'([^'"]*)'$/, '"$1"');
        }
        css.addAtRule(ast, { name: "plugin", params: '"@iconify/tailwind4"', append: true });
      }),
    );

    sv.removeFile(barrel);

    // The Drizzle config sits with the schema and its migrations, and needs no credentials:
    // drizzle-kit only writes and checks migrations, which wrangler applies.
    const schema = `${directory.lib}/server/db/schema.${language}`;
    const migrations = `${directory.lib}/server/db/migrations`;
    const config = `${directory.lib}/server/db/config.${language}`;
    if (!spa) {
      sv.removeFile(drizzleConfig);
      sv.removeFile(".env");
      sv.removeFile(".env.example");
      sv.file(
        config,
        () => `import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./${schema}",
  out: "./${migrations}",
});
`,
      );
      sv.file(
        typeConfig,
        transforms.json(({ data }) => {
          data.include = data.include.filter((it: string) => it !== drizzleConfig);
        }),
      );
    }

    if (vitePlus) {
      sv.file(
        formatConfig,
        transforms.script(({ ast, js }) => {
          const fmt = js.object.property(js.vite.getConfig(ast), {
            name: "fmt",
            fallback: js.object.create({}),
          });
          // Without it, `vp fmt` and `vp check` skip .svelte files.
          js.object.property(fmt, { name: "svelte", fallback: js.object.create({}) });
          js.object.property(fmt, { name: "sortImports", fallback: js.common.createLiteral(true) });
          // drizzle-kit writes and rewrites these in its own format; the .sql migrations stay.
          if (!spa) {
            js.array.append(
              js.object.property(fmt, { name: "ignorePatterns", fallback: js.array.create() }),
              posix.join(app, migrations, "meta/**"),
            );
          }
        }),
      );
    }

    const worker = app === "." ? "web" : posix.basename(app);
    // Declares this app's Worker and its database, named after the Worker, creating the file if
    // needed. An app declared already, under any Worker name, is left as it is.
    sv.file(deployTs, (content) => {
      if (content.includes(`"${app}"`) || content.includes(`'${app}'`)) return false;
      return transforms.script(({ ast, js }) => {
        js.imports.addNamed(ast, {
          from: "@dankudev/danku/deploy/cloudflare",
          imports: spa ? ["Worker", "Zone"] : ["D1", "Worker", "Zone"],
        });
        if (!zone) {
          ast.body.push(
            js.common.parseStatement(`const ${zoneName} = new Zone(${JSON.stringify(domain)});`),
          );
        }
        const inputs = [
          `app: ${JSON.stringify(app)}`,
          zoneName === "zone" ? "zone" : `zone: ${zoneName}`,
          ...(subdomain ? [`subdomain: ${JSON.stringify(subdomain)}`] : []),
          ...(spa
            ? []
            : [
                `bindings: { DB: new D1(${JSON.stringify(`${worker}-db`)}, { migrations: ${JSON.stringify(posix.join(app, migrations))} }) }`,
              ]),
        ];
        ast.body.push(
          js.common.parseStatement(
            `new Worker(${JSON.stringify(worker)}, { ${inputs.join(", ")} });`,
          ),
        );
      })(content);
    });

    sv.devDependency("@dankudev/danku", pkg.version);
    if (root !== ".") {
      sv.file(
        join(root, "package.json"),
        transforms.json(({ data }) => {
          (data.devDependencies ??= {})["@dankudev/danku"] = pkg.version;
        }),
      );
    }

    sv.file(
      file.package,
      transforms.json(({ data }) => {
        const scripts = data.scripts as Record<string, string>;
        // `danku generate` writes wrangler.jsonc, src/env and a server app's Worker types, not
        // committed:
        // `prepare` writes them right after an install, and `check` regenerates them before type
        // checking. It only rewrites what changed, so it's cheap to repeat.
        scripts.prepare = "danku generate && svelte-kit sync";
        scripts.check = [
          "danku generate",
          "svelte-kit sync",
          // Fails on migration files that don't fit together, e.g. two branches' migrations.
          ...(spa ? [] : [`drizzle-kit check --config ${config}`]),
          ...(vitePlus ? ["vp check --deny-warnings"] : []),
          `svelte-check --tsconfig ./${typeConfig}`,
        ].join(" && ");
        delete (data.imports as Record<string, string>)["#lib"];
        if (spa) {
          // The build as Cloudflare serves it, from the generated wrangler.jsonc.
          scripts.preview = "wrangler dev --port 4173";
          return;
        }
        scripts.build = scripts.build.replace("wrangler types --check && ", "");
        delete scripts.gen;
        for (const name of Object.keys(drizzleScripts)) delete scripts[name];
        // `migrations:add` writes a migration from the changes to the schema; `migrations:apply`
        // applies new ones to the local database. `danku deploy` applies them in the cloud.
        scripts["migrations:add"] = `drizzle-kit generate --config ${config}`;
        scripts["migrations:apply"] = "wrangler d1 migrations apply DB --local";
      }),
    );

    sv.file(
      file.gitignore,
      transforms.text(({ content, text }) => {
        if (content.length === 0) return false;
        content = text.add(content, "wrangler.jsonc", {
          comment: "Generated by danku from danku/deploy.ts",
          separator: true,
        });
        if (!spa) content = text.add(content, "worker-configuration.d.ts");
        // Kit's environment variables: the Worker's `env` in deploy.ts.
        return text.add(content, `/src/env.${language}`);
      }),
    );

    if (spa) {
      // sv's static adapter adds neither: `danku deploy` uploads with wrangler, and `preview`
      // serves with it, on workerd.
      sv.devDependency("wrangler", "^4.97.0");
      if (packageManager === "pnpm") {
        sv.file(
          file.findUp("pnpm-workspace.yaml"),
          pnpm.allowBuilds({ cwd, packages: ["workerd"] }),
        );
      }
      // Cloudflare serves index.html for every path without a file (the generated wrangler.jsonc
      // says so), so it must be the fallback page, which starts the app in the browser.
      svelteConfig.edit({ sv, cwd }, ({ js, property }) => {
        const adapter = property("adapter", {
          fallback: js.functions.createCall({ name: "adapter", args: [], useIdentifiers: true }),
        });
        adapter.arguments = [js.object.create({ fallback: "index.html" })];
      });
      sv.file(
        `${routes}/+layout.${language}`,
        () => `// A single-page app: pages render in the browser only, from the fallback page Cloudflare serves
// for every path without a file.
export const ssr = false;
`,
      );
      sv.file(
        robots,
        () => `# An app, not a website: search engines stay out.
User-agent: *
Disallow: /
`,
      );
      return;
    }

    // Prerendered pages get the address deploy.ts serves the app on, rather than Kit's placeholder
    // (http://sveltekit-prerender), and every page links its assets from the site root, so the
    // links hold wherever the HTML is served from.
    svelteConfig.edit({ sv, cwd }, ({ ast, js, comments, property }) => {
      js.imports.addNamed(ast, { from: "@dankudev/danku/vite", imports: ["origin"] });
      const statement = js.common.parseStatement(
        "const appOrigin = await origin(import.meta.dirname);",
      );
      comments.add(statement, {
        type: "Line",
        value:
          " Where a build is served: in CI, the app's domain in danku/deploy.ts; locally, preview's localhost:4173.",
      });
      const imports = ast.body.filter((node) => node.type === "ImportDeclaration").length;
      ast.body.splice(imports, 0, statement);
      js.object.overrideProperties(property("paths", { fallback: js.object.create({}) }), {
        origin: js.variables.createIdentifier("appOrigin"),
        relative: false,
      });
    });

    // Every page is prerendered, and its load returns its title and description, which the layout
    // puts in <svelte:head>. Its URLs, robots.txt's sitemap and the sitemap itself are absolute,
    // from the prerendered `url.origin`: the app's domain in deploy.ts.
    sv.file(
      `${routes}/+layout.${language}`,
      () => `// Every page is built into HTML once, which Cloudflare serves without running the Worker. A page
// that must run on each request, e.g. to read cookies, opts out: \`export const prerender = false\`.
export const prerender = true;
`,
    );
    sv.file(
      `${directory.src}/app.d.ts`,
      transforms.script(({ ast, js, comments }) => {
        const pageData = js.kit.addGlobalAppInterface(ast, { name: "PageData" });
        comments.remove((it) => it.type === "Line" && it.value.trim() === "interface PageData {}");
        comments.add(pageData, {
          type: "Line",
          value: " What every page's load returns, for its <svelte:head> in +layout.svelte",
        });
        pageData.body.body.push(
          js.common.createTypeProperty("title", "string"),
          js.common.createTypeProperty("description", "string"),
        );
      }),
    );
    const url = "{page.url.origin}{page.url.pathname}";
    sv.file(
      layout,
      transforms.svelteScript({ language }, ({ ast, svelte, js }) => {
        const script = ast.instance.content;
        js.imports.addNamed(script, { from: "$app/env", imports: ["building", "dev"] });
        js.imports.addNamed(script, { from: "$app/state", imports: ["page"] });
        // Right after the imports: sv-utils repeats the JSDoc of the script's last statement after
        // a statement appended below it.
        const imports = script.body.filter(
          (node: { type: string }) => node.type === "ImportDeclaration",
        ).length;
        script.body.splice(
          imports,
          0,
          js.common.parseStatement(
            "if ((dev || building) && !page.error && !(page.data.title && page.data.description)) { throw new Error(`${page.url.pathname} has no title or description: return them from the load in its +page file`); }",
          ),
        );
        const head = ast.fragment.nodes.find(
          (node: { type: string }) => node.type === "SvelteHead",
        )!;
        svelte.addFragment(
          head,
          `<!-- From each page's load (typed by App.PageData in app.d.ts). The script above stops a page without them: in dev, and in the build, which prerenders every page. -->
<title>{page.data.title}</title>
<meta name="description" content={page.data.description} />
<meta property="og:type" content="website" />
<meta property="og:title" content={page.data.title} />
<meta property="og:description" content={page.data.description} />
<link rel="canonical" href="${url}" />
<meta property="og:url" content="${url}" />
<!-- Uncomment once static/og.png exists: the build fails on a link to a missing file. -->
<!-- <meta property="og:image" content="{page.url.origin}/og.png" /> -->`,
        );
      }),
    );
    // `./$types` annotations: TypeScript's, or JSDoc's in JavaScript.
    const typesImport = (type: string) =>
      language === "ts" ? `import type { ${type} } from "./$types";\n\n` : "";
    const typed = (name: string, type: string) =>
      language === "ts"
        ? `export const ${name}: ${type} =`
        : `/** @type {import("./$types").${type}} */\nexport const ${name} =`;
    sv.file(
      `${routes}/+page.${language}`,
      () => `${typesImport("PageLoad")}${typed("load", "PageLoad")} () => ({
  title: "Welcome to SvelteKit",
  description: "Visit svelte.dev/docs/kit to read the documentation",
});
`,
    );
    // Replaced by a route, for robots.txt's absolute sitemap URL; a static file would win over it.
    sv.removeFile(robots);
    const prerendered = `// A +server file isn't prerendered with the pages unless it says so; prerendered, its \`url.origin\`
// is the app's domain in danku/deploy.ts.
export const prerender = true;`;
    sv.file(
      `${routes}/robots.txt/+server.${language}`,
      () => `${typesImport("RequestHandler")}${prerendered}

${typed("GET", "RequestHandler")} ({ url }) =>
  new Response(\`User-agent: *\\nDisallow:\\n\\nSitemap: \${url.origin}/sitemap.xml\\n\`, {
    headers: { "Content-Type": "text/plain" },
  });
`,
    );
    sv.file(
      `${routes}/sitemap.xml/+server.${language}`,
      () => `${typesImport("RequestHandler")}${prerendered}

// Each page's path, from its file: without route groups like (marketing), and without pages that
// take a parameter like [slug], whose paths come from their content. Leave out pages that aren't
// public with a pattern after the first, e.g. "!/${routes}/app/**".
const paths = Object.keys(import.meta.glob(["/${routes}/**/+page.svelte"]))
  .filter((file) => !file.includes("["))
  .map(
    (file) =>
    file.slice("/${routes}".length, -"/+page.svelte".length).replace(/\\/\\([^)]*\\)/g, "") || "/",
  );

${typed("GET", "RequestHandler")} ({ url }) =>
  new Response(
    \`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
\${paths.map((path) => \`  <url><loc>\${url.origin}\${path}</loc></url>\`).join("\\n")}
</urlset>
\`,
    { headers: { "Content-Type": "application/xml" } },
  );
`,
    );
  },

  nextSteps: ({ options }) => [
    "Before the first deploy, add the domain to Cloudflare and switch it to Cloudflare's nameservers: danku deploy waits until its zone is active",
    ...(options.spa
      ? [
          "Load data in the browser, from the load functions in +page and +layout files: a static app has no server, so danku generate refuses +server, +page.server, +layout.server and hooks.server files",
        ]
      : [
          "Give each page a title and description from a load typed PageLoad in its +page file, as src/routes/+page does: type checking fails on a typed load without them, the build on a page without them",
          "Add a 1200×630 static/og.png, each page's preview when shared, then uncomment og:image in src/routes/+layout.svelte",
        ]),
    'Add the icon sets you want from https://icones.js.org as dev dependencies (e.g. @iconify-json/ph for Phosphor), then use them as Tailwind classes: <span class="icon-[ph--house]"></span>',
    ...(options.spa
      ? []
      : [
          "Declare the app's cloud resources in danku/deploy.ts",
          "Replace the example task table in src/lib/server/db/schema, then run migrations:add and migrations:apply",
        ]),
  ],
});
