import type { RequestHandler } from "./$types";

export const prerender = true;

// Every page's path, without route groups like (marketing). Pages with a parameter like [slug] get
// their paths from their content. Leave out private pages with "!/src/routes/app/**".
const paths = Object.keys(import.meta.glob(["/src/routes/**/+page.{svelte,svx}"]))
  .filter((file) => !file.includes("["))
  .map(
    (file) =>
      file.slice("/src/routes".length, file.lastIndexOf("/")).replaceAll(/\/\([^)]*\)/g, "") || "/",
  );

export const GET: RequestHandler = ({ url }) =>
  new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((path) => `  <url><loc>${url.origin}${path}</loc></url>`).join("\n")}
</urlset>
`,
    { headers: { "Content-Type": "application/xml" } },
  );
