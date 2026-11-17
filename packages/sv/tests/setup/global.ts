import { resolve } from "node:path";

import { setupGlobal } from "sv/testing";

// Annotated: the declaration build cannot name the inferred Vitest type.
const globalSetup: ReturnType<typeof setupGlobal> = setupGlobal({
  TEST_DIR: resolve(import.meta.dirname, "..", "..", ".test-output"),
});

export default globalSetup;
