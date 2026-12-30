import type { RequestHandler } from "./$types";

// Sends PostHog's requests through our own domain, so that ad blockers don't stop them.
export const fallback: RequestHandler = ({ request, params, url, getClientAddress }) => {
  const path = params.path.replaceAll("~", "/");
  const host = /^(static|array)\//.test(path) ? "us-assets.i.posthog.com" : "us.i.posthog.com";

  const proxied = new Request(`https://${host}/${path}${url.search}`, request);
  proxied.headers.delete("cookie");
  proxied.headers.set("X-Forwarded-For", getClientAddress());
  return fetch(proxied);
};
