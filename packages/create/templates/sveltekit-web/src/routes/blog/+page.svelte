<script lang="ts">
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

<h1>Blog</h1>
<ul>
  {#each data.articles as { path, title, date } (path)}
    <li><a href={path}>{title}</a> <time datetime={date}>{date}</time></li>
  {/each}
</ul>
