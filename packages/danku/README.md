# @dankudev/danku

Create a danku project, then declare its cloud resources in `danku/deploy.ts` and deploy them, without a state file.

```bash
vpx @dankudev/danku create my-app example.com   # a new repository in ./my-app
```

Inside the project, danku is a devDependency: package.json scripts call `danku …` directly, and in a terminal you run it with `vpx danku …` (or `vp exec danku …`).

## Commands

- `danku create <project> <domain> [--client <domain>]`: a new repository with a Vite+ monorepo and two SvelteKit apps on Cloudflare Workers: `apps/web`, server-rendered with a D1 database, served on `<domain>`, and `apps/client`, a single-page app, served on `--client` (by default `app.<domain>`, in the same zone). `<project>` is the folder and project name (lowercase letters, digits and dashes); a domain is the domain itself, e.g. `example.com` (lowercase, without `www.`), which you add to Cloudflare before the first deploy. Refuses to run inside an existing repository.
- `danku generate`: writes the files apps need from `danku/deploy.ts`, today each Worker's `wrangler.jsonc` and `src/env.ts` (see [Environment variables](#environment-variables)) and, for an app with server code, its types. Offline; inside an app's folder it only generates that app. A Worker's app is built with `@sveltejs/adapter-cloudflare`, or with `@sveltejs/adapter-static` for a single-page app: Cloudflare serves its build as files, and `index.html` for any other path. Such an app has no server, so it can't have bindings, secrets, or `+server`, `+page.server`, `+layout.server` and `hooks.server` files, which it would never run: `generate` and `deploy` refuse them.
- `danku deploy`: makes the cloud match `danku/deploy.ts`. With `CI` set it deploys production; anywhere else it skips kinds local tools provide. Before any change, it lists every environment variable it needs and doesn't have: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and the Workers' secrets. An empty value counts as missing, since that's how GitHub Actions passes an unset secret.

## Environment variables

Everything an app reads from its environment is declared in its Worker's `env`, as a `secret()` or a `variable()`:

```ts
import { D1, secret, variable, Worker, Zone } from "@dankudev/danku/deploy/cloudflare";

new Worker("web", {
  app: "apps/web",
  zone,
  bindings: { DB: db },
  env: {
    STRIPE_SECRET_KEY: secret({ description: "Stripe's secret key" }),
    POSTHOG_KEY: variable({ description: "PostHog's project key" }),
  },
});
```

- A `secret()` is private: only server code can import it, from `$app/env/private`. The app reads it when it starts, from its Worker on Cloudflare, which stores it encrypted; it's never in the build. A single-page app has no server to keep one, so its Worker can't have a secret.
- A `variable()` is public: any code can import it, from `$app/env/public`. It's built into the app, so anyone can read it in the browser: anything visitors shouldn't see is a secret.
- Each value is the environment variable with the same name. Locally, put it in the app's `.env`, which git ignores. Until every one has a value, SvelteKit answers every page in `vp dev` with an error naming the missing ones, and `vp build` fails. An empty value is enough when you don't need the real one.
- In CI, pass them all to the whole job as environment variables: `vp build` reads both kinds, and `danku deploy` uploads the secrets to the Worker. A changed secret redeploys the Worker, even with the same build; a changed variable changes the build. A secret the Worker has that `deploy.ts` doesn't declare is removed the next time the Worker is updated, including one set in the dashboard.
- `danku generate` declares them in each app's `src/env.ts`, SvelteKit's file for environment variables, with their `description`s. danku writes that file for every app, even without any variables. Apps the add-on sets up ignore it in git, like `wrangler.jsonc`; in an older app, add `/src/env.ts` to its `.gitignore`. `generate` stops on one written by hand instead of overwriting it.
