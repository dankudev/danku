import { anchors } from "@mdsvex/plugin-anchors";
import { callouts } from "@mdsvex/plugin-callouts";
import { code_blocks } from "@mdsvex/plugin-code-blocks";
import { embeds } from "@mdsvex/plugin-embeds";
import { external_links } from "@mdsvex/plugin-external-links";
import { figures } from "@mdsvex/plugin-figures";
import { link_check } from "@mdsvex/plugin-link-check";
import { toc } from "@mdsvex/plugin-toc";
import adapter from "@sveltejs/adapter-cloudflare";
import { enhancedImages } from "@sveltejs/enhanced-img";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { mdsvex } from "mdsvex";
import { defineConfig, lazyPlugins } from "vite-plus";

const origin = process.env.CI ? "https://example.com" : "http://localhost:4173";

export default defineConfig({
  plugins: lazyPlugins(() => [
    mdsvex({
      heading_ids: true,
      unwrap_images: true,
      plugins: [
        callouts(),
        code_blocks(),
        embeds(),
        figures(),
        anchors(),
        toc(),
        external_links({ target: "_blank" }),
        link_check(),
      ],
    }),
    enhancedImages(),
    tailwindcss(),
    sveltekit({
      compilerOptions: {
        // Force runes mode for the project, except for libraries. Can be removed in svelte 6.
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes("node_modules") ? undefined : true,
        experimental: { async: true },
      },
      adapter: adapter(),
      paths: { origin, relative: false },
      experimental: { remoteFunctions: true },
    }),
  ]),
});
