# @dankudev/sv

An [sv](https://svelte.dev/docs/cli) add-on that sets up a new SvelteKit app on Cloudflare Workers the danku way: server-rendered, or a single-page app with `spa:yes`. `danku create` runs it for both of its apps, after sv's own add-ons:

```bash
# Server-rendered, with a database
pnpm dlx sv add sveltekit-adapter=adapter:cloudflare+cfTarget:workers drizzle=database:d1 @dankudev/sv=spa:no+domain:example.com
# A single-page app
pnpm dlx sv add sveltekit-adapter=adapter:static @dankudev/sv=spa:yes+domain:app.example.com
```

A server-rendered app needs `@sveltejs/adapter-cloudflare` and Drizzle on D1, a single-page app `@sveltejs/adapter-static` (sv's `sveltekit-adapter` and `drizzle` add-ons above); both need the app's domain, and get Tailwind if they have none. The add-on rewrites what those add-ons generate, so it stops with an error, before changing anything, on an app where that's no longer as sv wrote it.

Every app gets:

- The app's Worker in `danku/deploy.ts`, served on the required `domain` option (`danku create` passes its domains). The Worker goes in the zone `deploy.ts` already declares for that domain, or for a parent domain of it on a subdomain (`domain:app.example.com` gives `zone: exampleCom, subdomain: "app"`); otherwise in a new zone, a variable named after its domain in camelCase (`const exampleCom = new Zone("example.com")`, `mySiteCoUk` for `my-site.co.uk`, `zone1passwordCom` for a domain starting with a digit). Add the domain to Cloudflare before the first deploy: `danku deploy` waits until its zone is active.
- `wrangler.jsonc`, written by `danku generate` from `danku/deploy.ts` and gitignored: `prepare` writes it after an install, and `check` before type checking.
- `src/env.ts`, generated and gitignored the same way: SvelteKit's declaration of the app's environment variables, which are declared in its Worker's `env` in `danku/deploy.ts`, as a `secret()` (server only, from `$app/env/private`) or a `variable()` (public, from `$app/env/public`), not in this file.
- Icons as Tailwind classes with `@iconify/tailwind4`. It adds no icon set: install the ones you use from [Icônes](https://icones.js.org), e.g. `@iconify-json/ph` for `<span class="icon-[ph--house]"></span>`.
- When the app (or its monorepo root) uses Vite+: `check` also runs `vp check --deny-warnings`, and the repo root's `vite.config.ts` formats `.svelte` files and sorts imports.
- No barrel file: sv's placeholder `src/lib/index.ts` and the bare `#lib` import are removed; `#lib/*` still imports any file in `src/lib`.

## A server-rendered app

The default, which also gets:

- A D1 database for its Worker, named `<worker>-db` and bound as `DB`.
- In the app's `vite.config`, SvelteKit's `paths`: `origin` is where a build is served (`origin()` from `@dankudev/danku/vite`): in CI, the domain `danku/deploy.ts` serves the app on; locally, `preview`'s `http://localhost:4173`. So prerendered pages get the real address instead of `http://sveltekit-prerender`, and a local preview accepts its own form posts. `relative: false` links assets from the site root.
- SEO. Every page is prerendered (`export const prerender = true` in `src/routes/+layout.ts`; a page that has to run on each request opts out). Each page's load returns its `title` and `description`, which `App.PageData` in `app.d.ts` requires of a load typed `PageLoad`, as `src/routes/+page.ts` is. The root layout puts them in `<title>`, the description meta tag and Open Graph's `og:title` and `og:description`, and throws on a page without them, in dev and in the build. With the app's domain as the prerendered address, it also writes:
  - absolute URLs in the head: `canonical`, `og:url`, and `og:image` for a `static/og.png` (1200×630) you add, commented out until then, since the build fails on a link to a missing file;
  - `robots.txt` and `sitemap.xml` as prerendered routes, in place of sv's `static/robots.txt`, so the sitemap's URLs are absolute. The sitemap lists every page without a `[parameter]` in its path.
- Migrations applied by wrangler rather than Drizzle, so the local database gets the same ones as the deployed one: `migrations:add` writes one from the changes to `src/lib/server/db/schema.ts`, `migrations:apply` applies new ones locally, and `danku deploy` applies them in the cloud before uploading the Worker. `check` runs `drizzle-kit check` on them, and the root's formatter skips the files drizzle-kit writes in `migrations/meta`.
- The Drizzle config in `src/lib/server/db/config.ts`, next to the schema and its `migrations` folder, without credentials. sv's `.env` and `.env.example`, which only held them, are removed, as are `db:push` and `db:studio`, which needed them. sv's example `task` table stays, to be replaced with your own.
- Worker types (`worker-configuration.d.ts`), generated and gitignored like `wrangler.jsonc`; `build` doesn't need them.

## A single-page app

With `spa:yes`: files only, rendered in the browser, with no server code to run. It gets:

- `adapter({ fallback: "index.html" })`, and `export const ssr = false` in `src/routes/+layout.ts`. Cloudflare serves the build's files, and `index.html` for any other path, where the app's router takes over.
- No server code: `danku generate` refuses `+server`, `+page.server`, `+layout.server` and `hooks.server` files, which the build would accept and never run, so load data in the browser, from `+page.ts` and `+layout.ts`. No database, secrets, Worker types or SEO either.
- `static/robots.txt` keeping search engines out: it's an app, not a website.
- `wrangler`, which `danku deploy` uploads the build with, and `preview` with `wrangler dev`, which serves the build as Cloudflare does, on `http://localhost:4173`. Its runtime, workerd, is allowed to run its install script.

## Development

```bash
vp install
vp test
vp pack
```

Try the add-on on a SvelteKit project:

```bash
vp pack
pnpm dlx sv add file:<path-to>/packages/sv --cwd <project>
```
