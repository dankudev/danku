#!/usr/bin/env node

import { cp, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

/** The folders in templates/ that make up a project, and where each one goes in it. */
const layers = [
  { files: "monorepo", to: "." },
  { files: "sveltekit-web", to: "apps/web" },
];

async function main() {
  const { positionals } = parseArgs({ allowPositionals: true });
  const [project = "", domain = ""] = positionals;
  if (
    positionals.length !== 2 ||
    !/^[a-z0-9][a-z0-9-]*$/.test(project) ||
    !/^(?!www\.)([a-z0-9-]+\.)+[a-z0-9-]+$/.test(domain)
  ) {
    throw new Error(
      "Pass a project name and its domain in lowercase, without www, e.g. my-app example.com",
    );
  }

  // Fails if the folder exists, so nothing is ever overwritten.
  await mkdir(project);
  for (const { files, to } of layers) {
    const from = path.join(import.meta.dirname, "../templates", files);
    await cp(from, path.join(project, to), {
      recursive: true,
      filter: (source) => path.basename(source) !== "node_modules",
    });
  }
  // npm leaves files named .gitignore out of published packages.
  await rename(path.join(project, "_gitignore"), path.join(project, ".gitignore"));

  for (const entry of await readdir(project, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const file = path.join(entry.parentPath, entry.name);
    const template = await readFile(file, "utf8");
    const text = template.replaceAll("my-app", project).replaceAll("example.com", domain);
    if (text !== template) {
      await writeFile(file, text);
    }
  }

  process.stdout.write(`Created ${project}\n`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
