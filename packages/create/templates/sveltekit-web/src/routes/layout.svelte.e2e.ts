import { expect, test } from "@playwright/test";

test("every page has a title and description", async ({ page, request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  for (const [, url = ""] of sitemap.matchAll(/<loc>(.*?)<\/loc>/g)) {
    await page.goto(url);
    await expect.soft(page, url).toHaveTitle(/./);
    await expect
      .soft(page.locator('meta[name="description"]'), url)
      .toHaveAttribute("content", /./);
  }
});
