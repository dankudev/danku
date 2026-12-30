<script lang="ts">
  import { page } from "$app/state";

  import favicon from "#lib/assets/favicon.svg";

  import type { LayoutProps } from "./$types";

  import "./layout.css";

  let { children }: LayoutProps = $props();
  const url = $derived(page.url.origin + page.url.pathname);
</script>

<svelte:head>
  <link rel="icon" href={favicon} />
  <title>{page.data.title}</title>
  <meta name="description" content={page.data.description} />
  <link rel="canonical" href={url} />
  <meta property="og:type" content="website" />
  <meta property="og:url" content={url} />
  <meta property="og:title" content={page.data.title} />
  <meta property="og:description" content={page.data.description} />
  <meta property="og:image" content="{url.replace(/\/$/, '')}/og.png" />
</svelte:head>

{@render children()}
