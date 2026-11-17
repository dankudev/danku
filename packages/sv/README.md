# @dankudev/sv

An [sv](https://svelte.dev/docs/cli) add-on that sets up a new SvelteKit app on Cloudflare Workers the danku way. `danku create` runs it, after sv's own add-ons:

```bash
pnpm dlx sv add sveltekit-adapter=adapter:cloudflare+cfTarget:workers drizzle=database:d1 @dankudev
```

It needs `@sveltejs/adapter-cloudflare` and Drizzle on D1 (sv's `sveltekit-adapter` and `drizzle` add-ons above), and adds Tailwind if the app has none. It rewrites what those add-ons generate, so it stops with an error, before changing anything, on an app where that's no longer as sv wrote it.

What it sets up:

- Icons as Tailwind classes with `@iconify/tailwind4`. It adds no icon set: install the ones you use from [Icônes](https://icones.js.org), e.g. `@iconify-json/ph` for `<span class="icon-[ph--house]"></span>`.
- The app's Worker and its D1 database, bound as `DB`, in `danku/deploy.ts`. With the `domain` option (`@dankudev/sv=domain:example.com`), the Worker is served on that domain (`zone: new Zone("example.com")`); without it, on workers.dev.
- In the app's `vite.config`, SvelteKit's `paths`: `origin` is where a build is served (`origin()` from `@dankudev/danku/vite`): in CI, the domain `danku/deploy.ts` serves the app on; locally, `preview`'s `http://localhost:4173`. So prerendered pages get the real address instead of `http://sveltekit-prerender`, and a local preview accepts its own form posts. `relative: false` links assets from the site root.
- SEO. Every page is prerendered (`export const prerender = true` in `src/routes/+layout.ts`; a page that has to run on each request opts out). Each page's load returns its `title` and `description`, which `App.PageData` in `app.d.ts` requires of a load typed `PageLoad`, as `src/routes/+page.ts` is. The root layout puts them in `<title>`, the description meta tag and Open Graph's `og:title` and `og:description`, and throws on a page without them, in dev and in the build. With the `domain` option, it also writes the following; without one, a prerendered page's address is Kit's placeholder (`http://sveltekit-prerender`), so they're left out:
  - absolute URLs in the head: `canonical`, `og:url`, and `og:image` for a `static/og.png` (1200×630) you add, commented out until then, since the build fails on a link to a missing file;
  - `robots.txt` and `sitemap.xml` as prerendered routes, in place of sv's `static/robots.txt`, so the sitemap's URLs are absolute. The sitemap lists every page without a `[parameter]` in its path.
- Migrations applied by wrangler rather than Drizzle, so the local database gets the same ones as the deployed one: `migrations:add` writes one from the changes to `src/lib/server/db/schema.ts`, `migrations:apply` applies new ones locally, and `danku deploy` applies them in the cloud before uploading the Worker. `check` runs `drizzle-kit check` on them.
- The Drizzle config in `src/lib/server/db/config.ts`, next to the schema and its `migrations` folder, without credentials. sv's `.env` and `.env.example`, which only held them, are removed, as are `db:push` and `db:studio`, which needed them. sv's example `task` table stays, to be replaced with your own.
- Worker types (`worker-configuration.d.ts`) that are generated, not committed: `prepare` writes them after an install, `check` regenerates them before type checking, `build` doesn't need them. They're gitignored.
- When the app (or its monorepo root) uses Vite+: `check` also runs `vp check --deny-warnings`, and the repo root's `vite.config.ts` formats `.svelte` files, sorts imports, and skips the files drizzle-kit writes in `migrations/meta`.
- No barrel file: sv's placeholder `src/lib/index.ts` and the bare `#lib` import are removed; `#lib/*` still imports any file in `src/lib`.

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
