import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, test } from "vite-plus/test";

test("creates a project with its own name and domain", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "create-"));
  try {
    const bin = path.join(import.meta.dirname, "../bin/index.ts");
    execFileSync(process.execPath, [bin, "acme", "acme.dev"], { cwd });

    const project = path.join(cwd, "acme");
    expect(readdirSync(project).toSorted()).toEqual([
      ".gitattributes",
      ".gitignore",
      ".vscode",
      "AGENTS.md",
      "README.md",
      "apps",
      "package.json",
      "pnpm-workspace.yaml",
      "tsconfig.json",
      "vite.config.ts",
    ]);
    expect(readFileSync(path.join(project, "package.json"), "utf8")).toContain('"name": "acme"');
    expect(readFileSync(path.join(project, "README.md"), "utf8")).toBe(
      "# acme\n\nRuns on https://acme.dev.\n",
    );
    expect(readFileSync(path.join(project, "apps/web/vite.config.ts"), "utf8")).toContain(
      '"https://acme.dev"',
    );
  } finally {
    rmSync(cwd, { recursive: true });
  }
});
