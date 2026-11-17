import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

import { CliError } from "../../error.ts";
import type { Run } from "../../run.ts";
import { type Owner, Resource, resources } from "../resource.ts";
import { cloudflare, listTagged, retag, tag } from "./api.ts";
import { Worker } from "./worker.ts";

/** What deploy.ts sets on a D1 database. */
export interface D1Inputs {
  /**
   * Its migrations folder, relative to the repo root, e.g. `apps/web/src/lib/server/db/migrations`:
   * `danku generate` points wrangler at it in each app that binds the database, and `danku deploy`
   * applies new migrations before uploading any Worker.
   */
  migrations?: string;
}

/** A Cloudflare D1 database. A data kind: never deleted, its orphans are only reported. */
export class D1 extends Resource<D1Inputs> {
  // Local dev uses wrangler's local D1.
  static ciOnly = true;

  static async list() {
    const { client, path } = cloudflare();
    const [tagged, databases] = await Promise.all([
      listTagged(),
      (async () => {
        const all: { uuid?: string; name?: string }[] = [];
        const perPage = 10_000; // Cloudflare's maximum
        for (let page = 1; ; page++) {
          const { data } = await client.d1ListDatabases({
            path,
            query: { page, per_page: perPage },
          });
          all.push(...(data.result ?? []));
          if ((data.result?.length ?? 0) < perPage) return all;
        }
      })(),
    ]);
    // D1's own list decides what exists, the tags who owns it: tags outlive their resource, so a
    // database deleted in the dashboard keeps showing up in the tag search. Database names are unique
    // per account, so untagged ones are returned too: deploy refuses to create over them.
    const owners = new Map(
      tagged.filter(({ type }) => type === "d1_database").map(({ id, owner }) => [id, owner]),
    );
    return databases.flatMap(({ uuid, name }) =>
      uuid ? [{ id: uuid, name: name ?? "", owner: owners.get(uuid), outputs: {} }] : [],
    );
  }

  constructor(name: string, inputs: D1Inputs = {}) {
    super(name, inputs);
    const { migrations } = inputs;
    if (migrations && (isAbsolute(migrations) || migrations.split(/[/\\]/).includes(".."))) {
      throw new CliError(
        `D1 "${name}": migrations must be a folder inside the repo, relative to its root`,
      );
    }
  }

  /** The app of a Worker that binds it: wrangler applies migrations with that app's config. */
  private app(): string | undefined {
    return resources.find(
      (it): it is Worker =>
        it instanceof Worker && Object.values(it.inputs.bindings ?? {}).includes(this),
    )?.inputs.app;
  }

  /**
   * Its migrations, as wrangler applies them: the `.sql` files directly in the folder, by name. None
   * until the first `migrations:add`.
   */
  private async migrationFiles(root: string): Promise<string[]> {
    if (!this.inputs.migrations) return [];
    const dir = join(root, this.inputs.migrations);
    const entries = await readdir(dir, { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      },
    );
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
      .map((entry) => join(dir, entry.name))
      .sort();
  }

  /** Its migrations, so a new one redeploys it. Empty without any, as before migrations existed. */
  async fingerprint(root: string): Promise<string> {
    const files = await this.migrationFiles(root);
    if (files.length === 0) return "";
    const hash = createHash("sha256");
    for (const file of files) {
      // Paths with `/` on every OS, so a laptop and CI agree on the hash.
      hash.update(relative(root, file).split(sep).join("/")).update(await readFile(file));
    }
    return hash.digest("hex");
  }

  check(): void {
    if (this.inputs.migrations && !this.app()) {
      throw new CliError(
        `D1 "${this.name}": no Worker binds it, so its migrations can't be applied; bind it to the app's Worker`,
      );
    }
  }

  async create(owner: Owner, root: string, run: Run): Promise<void> {
    const { client, path } = cloudflare();
    const { data } = await client.d1CreateDatabase({
      path,
      body: { name: this.cloudName(owner.project) },
    });
    const id = data.result?.uuid;
    // The spec marks every response field optional; a database without an id is a Cloudflare bug.
    if (!id) throw new Error("Cloudflare created a D1 database without returning its id");
    // Set before tagging, so the planner knows the database exists even if tagging fails.
    this.id = id;
    this.outputs = {};
    if (!this.inputs.migrations) return tag({ type: "d1_database", id }, owner);
    // Tagged without the hash until its migrations are applied, so failed ones are retried.
    await tag({ type: "d1_database", id }, { ...owner, hash: undefined });
    await this.update(owner, root, run);
  }

  /**
   * Applies new migrations, which wrangler tracks in the database itself, then the hash. Runs before
   * any Worker is uploaded, so new code never meets an old schema. Wrangler finds the database by
   * its name and, without a TTY, doesn't ask before applying.
   */
  async update(owner: Owner, root: string, run: Run): Promise<void> {
    if ((await this.migrationFiles(root)).length > 0) {
      await run(
        "vp",
        [
          "exec",
          "wrangler",
          "d1",
          "migrations",
          "apply",
          this.cloudName(owner.project),
          "--remote",
        ],
        join(root, this.app()!),
      );
    }
    await retag({ type: "d1_database", id: this.id! }, owner);
  }
}
