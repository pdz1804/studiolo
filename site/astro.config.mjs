// @ts-check
import { unified } from "@astrojs/markdown-remark";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import { guideLinks } from "./scripts/guide-links.mjs";

const repo = "https://github.com/pdz1804/studiolo";

export default defineConfig({
  site: "https://pdz1804.github.io",
  base: "/studiolo",
  markdown: { processor: unified({ remarkPlugins: [[guideLinks, { base: "/studiolo" }]] }) },
  integrations: [
    starlight({
      title: "Studiolo",
      description: "User guides for Studiolo, a local-first study desk for Windows.",
      favicon: "/favicon.svg",
      social: [{ icon: "github", label: "GitHub", href: repo }],
      editLink: { baseUrl: `${repo}/edit/main/site/` },
      customCss: [
        "@fontsource/be-vietnam-pro/400.css",
        "@fontsource/be-vietnam-pro/600.css",
        "@fontsource/be-vietnam-pro/700.css",
        "@fontsource/patrick-hand/400.css",
        "@fontsource/jetbrains-mono/400.css",
        "./src/styles/docs.css",
      ],
      sidebar: [
        {
          label: "Start here",
          items: ["guide", "guide/install", "guide/first-run"],
        },
        {
          label: "Keep what you learn",
          items: ["guide/capture-and-inbox", "guide/recall", "guide/library"],
        },
        {
          label: "Get things done",
          items: ["guide/board", "guide/chat-agents-skills", "guide/automations"],
        },
        {
          label: "Connect",
          items: ["guide/coding-agents", "guide/browser-bookmarklet"],
        },
        {
          label: "Help",
          items: [
            "guide/data-and-privacy",
            "guide/troubleshooting",
            { label: "Release notes", link: `${repo}/releases` },
          ],
        },
      ],
    }),
  ],
});
