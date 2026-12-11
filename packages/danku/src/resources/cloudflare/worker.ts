import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";

import { CliError } from "../../error.ts";
import type { Run } from "../../run.ts";
import { type Owner, Resource, resources } from "../resource.ts";
import { cloudflare, listTagged, retag, tag } from "./api.ts";
import type { D1 } from "./d1.ts";
import { hostnameIn, type InZone } from "./zone.ts";

/**
 * Pins the Workers runtime's behaviour for every Worker. danku sets it, so upgrading danku is how it
 * moves; keep it no later than the workerd in the newest wrangler, or local dev falls back to an
 * older date.
 */
export const compatibilityDate = "2026-10-13";

/** Where the app's `preview` script (`wrangler dev … --port 4173`) serves a local build. */
export const previewHost = "localhost:4173";

/** Where adapter-cloudflare writes the build, relative to the app. */
const output = ".svelte-kit/cloudflare";

/**
 * How an app is built, read from its package.json: `cloudflare` (adapter-cloudflare) runs the
 * app's server code, `static` (adapter-static) is files only, a SPA's fallback page included.
 */
export type Adapter = "cloudflare" | "static";

/** Every folder each adapter's build spans: `_worker.js` imports the server code from `-tmp`. */
const builds: Record<Adapter, string[]> = {
  cloudflare: [output, `${output}-tmp`],
  static: ["build"],
};

/** SvelteKit's server-only files, which a static app's build accepts and never runs. */
const serverFile = /(^|[/\\])(hooks\.server|\+server|\+page\.server|\+layout\.server)\.[jt]s$/;

/**
 * What deploy.ts sets on a Worker. Where the app is served: `zone` (example.com), or `subdomain` in
 * it (`"app"`, app.example.com); Cloudflare creates the DNS record and certificate. Without a zone,
 * the app is served on workers.dev.
 */
export type WorkerInputs = {
  /** The app's folder, relative to the repo root, e.g. `apps/web`. */
  app: string;
  /** Binding name → resource, e.g. `{ DB: db }`; the app reads them from `cloudflare:workers`. */
  bindings?: Record<string, D1>;
} & (InZone | { zone?: undefined; subdomain?: undefined });

/**
 * The app's wrangler config, which `danku generate` writes as wrangler.jsonc. `danku deploy` uploads
 * with that same file: wrangler finds each D1 database by its name, so the config needs no ids.
 */
export function wranglerConfig(worker: Worker, project: string, adapter: Adapter) {
  const hostname = worker.hostname();
  // No `workers_dev` or `preview_urls`: wrangler's defaults serve the app on workers.dev (with a
  // preview URL per version) without a domain, and only on the domain with one.
  const routes = hostname && { routes: [{ pattern: hostname, custom_domain: true }] };
  if (adapter === "static") {
    // No code: Cloudflare serves the files, and the fallback page for any other path, so the
    // SPA's router takes over in the browser.
    return {
      $schema: "./node_modules/wrangler/config-schema.json",
      name: worker.cloudName(project),
      compatibility_date: compatibilityDate,
      ...routes,
      assets: { directory: "build", not_found_handling: "single-page-application" },
    };
  }
  return {
    $schema: "./node_modules/wrangler/config-schema.json",
    name: worker.cloudName(project),
    main: `${output}/_worker.js`,
    compatibility_date: compatibilityDate,
    compatibility_flags: ["nodejs_compat"],
    ...(routes && {
      ...routes,
      // Without it, `wrangler dev` rewrites each request to the route's host (Origin included), so
      // a local build, which accepts form posts only from the preview's address, refuses them all.
      dev: { host: previewHost },
    }),
    assets: { binding: "ASSETS", directory: output },
    d1_databases: Object.entries(worker.inputs.bindings ?? {}).map(([binding, database]) => ({
      binding,
      database_name: database.cloudName(project),
      // Relative to the app, as wrangler reads it: `migrations:apply` there applies them locally.
      ...(database.inputs.migrations && {
        migrations_dir: posix.relative(worker.inputs.app, database.inputs.migrations),
      }),
    })),
  };
}

interface WorkerOutputs {
  /** The script name, which Cloudflare deletes it by. */
  name: string;
  /** Its custom domains: the `domain` it was deployed with. */
  domains: { id: string; hostname: string }[];
}

/**
 * A Cloudflare Worker running one app, uploaded with wrangler from the app's build output. Not data:
 * one removed from deploy.ts is deleted, with its custom domain.
 */
export class Worker extends Resource<WorkerInputs, WorkerOutputs> {
  // Local dev runs the app with Vite and wrangler's local runtime.
  static ciOnly = true;
  /** The account's workers.dev subdomain, read by list(); unset when the account has none. */
  static subdomain: string | undefined;

  static async list() {
    const { client, path } = cloudflare();
    const [tagged, scripts, domains, subdomain] = await Promise.all([
      listTagged(),
      client.workerScriptListWorkers({ path }).then(({ data }) => data.result ?? []),
      client.workersDomainsList({ path }).then(({ data }) => data.result ?? []),
      // Only for printing URLs, so an account without one (or a failed read) isn't an error.
      client.workerSubdomainGetSubdomain({ path }).then(
        ({ data }) => data.result.subdomain,
        () => undefined,
      ),
    ]);
    Worker.subdomain = subdomain;
    // Cloudflare's own list decides what exists, the tags who owns it (as for D1). Script names are
    // unique per account, so untagged ones are returned too: deploy refuses to create over them.
    const owners = new Map(
      tagged.filter(({ type }) => type === "worker").map(({ id, owner }) => [id, owner]),
    );
    return scripts.flatMap(({ id: name, tag: id }) =>
      name && id
        ? [
            {
              id,
              name,
              owner: owners.get(id),
              outputs: {
                name,
                domains: domains
                  .filter(({ service }) => service === name)
                  .map(({ id, hostname }) => ({ id, hostname })),
              },
            },
          ]
        : [],
    );
  }

  /**
   * An orphan Worker on a hostname a declared Worker is now deployed to (a renamed Worker keeping its
   * domain): it has to let go of it before the new one can take it over.
   */
  static holds({ outputs }: { outputs: unknown }, declared: Resource[]): string | undefined {
    const { domains } = outputs as WorkerOutputs;
    return domains.find(({ hostname }) =>
      declared.some((it) => it instanceof Worker && it.hostname() === hostname),
    )?.hostname;
  }

  static async delete({ outputs }: { outputs: unknown }): Promise<void> {
    const { client, path } = cloudflare();
    const { name, domains } = outputs as WorkerOutputs;
    // Detaching a custom domain removes the DNS record and certificate Cloudflare made for it;
    // done explicitly rather than trusting the script's deletion to do it.
    for (const { id } of domains) {
      await client.workersDomainsDelete({ path: { ...path, domain_id: id } });
    }
    await client.workerScriptDeleteWorker({ path: { ...path, script_name: name } });
  }

  constructor(name: string, inputs: WorkerInputs) {
    super(name, inputs);
    // Fails on a subdomain that can't be a website's hostname.
    const hostname = this.hostname();
    // A custom domain serves one Worker: the second deploy would take it from the first.
    const same =
      hostname &&
      resources.find((it) => it instanceof Worker && it !== this && it.hostname() === hostname);
    if (same)
      throw new CliError(`Worker "${name}" is served on the same domain as Worker "${same.name}"`);
  }

  /**
   * How the app is built, from its package.json. Stops on an app danku can't deploy: one on neither
   * adapter, and a static one with bindings or server files, which it would accept and never run.
   */
  async adapter(root: string): Promise<Adapter> {
    const { app, bindings = {} } = this.inputs;
    const label = `Worker "${this.name}"`;
    const packageFile = join(root, app, "package.json");
    const pkg = (await readFile(packageFile, "utf8").then(
      (text) => JSON.parse(text),
      () => {
        throw new CliError(`${label}: ${packageFile} was not found`);
      },
    )) as { dependencies?: object; devDependencies?: object };
    const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };
    if ("@sveltejs/adapter-cloudflare" in dependencies) return "cloudflare";
    if (!("@sveltejs/adapter-static" in dependencies)) {
      throw new CliError(
        `${label}: ${app} must use @sveltejs/adapter-cloudflare, or @sveltejs/adapter-static for a static app`,
      );
    }
    if (Object.keys(bindings).length > 0) {
      throw new CliError(
        `${label}: ${app} is a static app (adapter-static), with no server to use bindings; remove them, or build it with adapter-cloudflare`,
      );
    }
    const files = await readdir(join(root, app, "src"), { recursive: true }).catch(() => []);
    const server = files.find((file) => serverFile.test(file));
    if (server) {
      throw new CliError(
        `${label}: ${posix.join(app, "src", server.split(sep).join("/"))} never runs in a static app (adapter-static); remove it, or build ${app} with adapter-cloudflare`,
      );
    }
    return "static";
  }

  /** Where it's served, if it has a zone: app.example.com. */
  hostname(): string | undefined {
    const { zone, subdomain } = this.inputs;
    return zone && hostnameIn({ zone, subdomain }, `Worker "${this.name}"`);
  }

  /** Where the app is served once deployed. */
  url(project: string): string | undefined {
    const hostname = this.hostname();
    if (hostname) return `https://${hostname}`;
    if (Worker.subdomain)
      return `https://${this.cloudName(project)}.${Worker.subdomain}.workers.dev`;
  }

  /** Cloudflare only serves custom domains on active zones; pending ones wait for nameservers. */
  check(): void {
    const { zone } = this.inputs;
    const status = zone?.outputs?.status;
    if (zone && status !== "active") {
      throw new CliError(
        `Worker "${this.name}": the domain ${zone.name} isn't active in Cloudflare yet (it's ${status}); finish adding it in the dashboard, then deploy again`,
      );
    }
  }

  /** The compatibility date and every file of the build, so a new build redeploys. */
  async fingerprint(root: string): Promise<string> {
    const app = join(root, this.inputs.app);
    const hash = createHash("sha256").update(compatibilityDate);
    for (const folder of builds[await this.adapter(root)]) {
      const dir = join(app, folder);
      const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => {
        throw new CliError(
          `Worker "${this.name}": ${this.inputs.app}/${folder} was not found; build the app before deploying`,
        );
      });
      const files = entries
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .sort();
      for (const file of files) {
        // Paths with `/` on every OS, so a laptop and CI agree on the hash.
        hash.update(relative(app, file).split(sep).join("/")).update(await readFile(file));
      }
    }
    return hash.digest("hex");
  }

  async create(owner: Owner, root: string, run: Run): Promise<void> {
    await this.upload(root, run);
    // Cloudflare tags a Worker by its immutable id, which exists only once uploaded.
    const { client, path } = cloudflare();
    const { data } = await client.workerScriptListWorkers({ path });
    const name = this.cloudName(owner.project);
    const id = data.result?.find((script) => script.id === name)?.tag;
    if (!id) throw new Error(`Cloudflare doesn't list the Worker ${name} just deployed`);
    this.id = id;
    await tag({ type: "worker", id }, owner);
  }

  async update(owner: Owner, root: string, run: Run): Promise<void> {
    await this.upload(root, run);
    await retag({ type: "worker", id: this.id! }, owner);
  }

  /**
   * Deploys the build with the app's wrangler.jsonc, as `danku generate` wrote it (CI runs it in
   * `prepare` and `build`). Without a TTY, wrangler doesn't write the database ids it finds back
   * into the file.
   */
  private async upload(root: string, run: Run): Promise<void> {
    await run("vp", ["exec", "wrangler", "deploy"], join(root, this.inputs.app));
  }
}
