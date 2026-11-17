import { createSetupTest } from "sv/testing";
import * as vitest from "vite-plus/test";

/** sv's test helper, given the Vitest that `vp test` runs. */
export const setupTest = createSetupTest(vitest);
