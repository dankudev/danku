import { ImageResponse } from "takumi-js/response";

import type { RequestHandler } from "./$types";

export const prerender = true;

// The image that shows when a page is shared: the page's title and our domain.
export const GET: RequestHandler = async ({ fetch, params, url }) => {
  const page = await fetch(`/${params.path}`);
  const [, title = ""] = (await page.text()).match(/<title>(.*?)<\/title>/) ?? [];

  return new ImageResponse(
    `<div style="display: flex; flex-direction: column; justify-content: space-between; width: 100%; height: 100%; padding: 80px; background: white">
      <div style="font-size: 72px; font-weight: 700">${title}</div>
      <div style="font-size: 32px">${url.host}</div>
    </div>`,
    { width: 1200, height: 630 },
  );
};
