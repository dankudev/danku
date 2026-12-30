import type { LayoutLoad } from "./$types";

export const prerender = true;

const pages = import.meta.glob<App.PageData>("./**/+page.svx", {
  query: "?metadata",
  import: "metadata",
});

export const load: LayoutLoad = ({ route }) => {
  const loadMetadata = pages[`.${route.id}/+page.svx`];
  return loadMetadata?.();
};
