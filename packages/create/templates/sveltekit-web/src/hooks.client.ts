import { POSTHOG_TOKEN } from "$app/env/public";
import type { ClientInit, HandleClientError } from "@sveltejs/kit/hooks";
import posthog from "posthog-js";

export const init: ClientInit = () => {
  if (POSTHOG_TOKEN) {
    posthog.init(POSTHOG_TOKEN, {
      api_host: "/relay",
      ui_host: "https://us.posthog.com",
      defaults: "2026-08-30",
      custom_campaign_params: ["ref"],
      // Ad blockers block PostHog's own paths, so /relay/i/v0/e/ becomes /relay/i~v0~e~.
      rewriteRequestPath: (url) => {
        const [, , ...path] = url.pathname.split("/");
        url.pathname = `/relay/${path.join("~")}`;
        return url;
      },
    });
  }
};

export const handleError: HandleClientError = ({ error, kind }) => {
  // Leaves out expected errors, such as 404s.
  if (POSTHOG_TOKEN && kind === "unknown") {
    posthog.captureException(error);
  }
};
