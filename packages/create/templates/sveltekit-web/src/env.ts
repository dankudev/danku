import { defineEnvVars } from "@sveltejs/kit/env";

export const variables = defineEnvVars({
  POSTHOG_TOKEN: { public: true, static: true, schema: (value) => value },
});
