#!/usr/bin/env node

import { parseArgs } from "node:util";

function main() {
  const { positionals } = parseArgs({
    allowPositionals: true,
    options: {},
  });
  const [project = ""] = positionals;
  if (positionals.length !== 1 || !/^[a-z0-9][a-z0-9-]*$/.test(project)) {
    throw new Error("Pass one project name: lowercase letters, digits and dashes, e.g. my-app");
  }

  process.stdout.write(`Project: ${project}\n`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
