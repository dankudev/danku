import type { PageLoad } from "./$types";

type Article = { title: string; description: string; date: string };

const files = import.meta.glob<Article>("./*/+page.svx", {
  query: "?metadata",
  import: "metadata",
  eager: true,
});

export const load: PageLoad = () => ({
  title: "Blog",
  description: "All articles",
  articles: Object.entries(files)
    .map(([file, article]) => ({
      ...article,
      path: file.replace(".", "/blog").replace("/+page.svx", ""),
    }))
    .toSorted((a, b) => b.date.localeCompare(a.date)),
});
