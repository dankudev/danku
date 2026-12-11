# @dankudev/danku

Create a danku project, then declare its cloud resources in `danku/deploy.ts` and deploy them, without a state file.

```bash
vpx @dankudev/danku create my-app example.com   # a new repository in ./my-app
```

Inside the project, danku is a devDependency: package.json scripts call `danku …` directly, and in a terminal you run it with `vpx danku …` (or `vp exec danku …`).

## Commands

- `danku create <project> <domain> [--client <domain>]`: a new repository with a Vite+ monorepo and two SvelteKit apps on Cloudflare Workers: `apps/web`, server-rendered with a D1 database, served on `<domain>`, and `apps/client`, a single-page app, served on `--client` (by default `app.<domain>`, in the same zone). `<project>` is the folder and project name (lowercase letters, digits and dashes); a domain is the domain itself, e.g. `example.com` (lowercase, without `www.`), which you add to Cloudflare before the first deploy. Refuses to run inside an existing repository.
- `danku generate`: writes the files apps need from `danku/deploy.ts`, today each Worker's `wrangler.jsonc` and, for an app with server code, its types. Offline; inside an app's folder it only generates that app. A Worker's app is built with `@sveltejs/adapter-cloudflare`, or with `@sveltejs/adapter-static` for a single-page app: Cloudflare serves its build as files, and `index.html` for any other path. Such an app has no server, so it can't have bindings, or `+server`, `+page.server`, `+layout.server` and `hooks.server` files, which it would never run: `generate` and `deploy` refuse them.
- `danku deploy`: makes the cloud match `danku/deploy.ts`. With `CI` set it deploys production; anywhere else it skips kinds local tools provide.
