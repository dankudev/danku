import { relative, sep } from "node:path";

import { CliError } from "./error.ts";
import { isProduction, loadProject } from "./project.ts";
import { previewHost, Worker } from "./resources/cloudflare/worker.ts";
import { resources } from "./resources/resource.ts";

/**
 * The address a build of the app is served on, for SvelteKit's `paths.origin` in the app's
 * vite.config.ts: `origin(import.meta.dirname)`. Prerendered pages use it as their origin, and the
 * built app accepts form posts and remote function calls only from it (`vp dev` ignores it).
 * - In CI, which builds production: its Worker's zone in danku/deploy.ts, e.g.
 *   `https://app.example.com`, or undefined without one (Kit's defaults).
 * - Anywhere else: the `preview` script's address, `http://localhost:4173`.
 *
 * Takes the app's own folder, not the working directory, since tools may load the config from
 * elsewhere.
 */
export async function origin(app: string): Promise<string | undefined> {
  const { root } = await loadProject(app);
  const path = relative(root, app).split(sep).join("/");
  const worker = resources.find(
    (it): it is Worker => it instanceof Worker && it.inputs.app === path,
  );
  if (!worker) throw new CliError(`danku/deploy.ts declares no Worker for ${path}`);
  if (!isProduction()) return `http://${previewHost}`;
  const hostname = worker.hostname();
  return hostname && `https://${hostname}`;
}
