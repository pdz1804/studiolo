// Fails the build when an internal link, image or anchor in the built site points nowhere.
// Astro does not add the base path to links written by hand, so a missing prefix shows up here.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../dist/", import.meta.url));
const BASE = "/studiolo";
const ORIGIN = "https://local.invalid";

const pages = readdirSync(root, { recursive: true })
  .map(String)
  .filter((name) => name.endsWith(".html"));
if (pages.length === 0) throw new Error("no built pages; run astro build first");

const cache = new Map();
function read(file) {
  if (!cache.has(file)) cache.set(file, readFileSync(file, "utf8"));
  return cache.get(file);
}

/** The file a path under the base serves, or null. */
function served(pathname) {
  const inside = decodeURIComponent(pathname.slice(BASE.length)).replace(/^\//, "");
  const direct = join(root, inside);
  if (existsSync(direct) && statSync(direct).isFile()) return direct;
  const index = join(direct, "index.html");
  return existsSync(index) ? index : null;
}

const broken = [];
for (const page of pages) {
  const file = join(root, page);
  const route = `${BASE}/${page.split(sep).join("/")}`.replace(/index\.html$/, "");
  const html = read(file);
  const links = [...html.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((match) => match[1]);
  for (const [, set] of html.matchAll(/\ssrcset="([^"]*)"/g)) {
    links.push(...set.split(",").map((part) => part.trim().split(/\s+/)[0]));
  }
  for (const link of links) {
    const url = new URL(link.replaceAll("&amp;", "&"), ORIGIN + route);
    if (url.origin !== ORIGIN) continue;
    const under = url.pathname === BASE || url.pathname.startsWith(`${BASE}/`);
    const target = under ? served(url.pathname) : null;
    const anchor = decodeURIComponent(url.hash.slice(1));
    if (!target || (anchor && !read(target).includes(`id="${anchor}"`))) {
      broken.push(`${relative(root, file)}: ${link}`);
    }
  }
}

// The guides are also read on GitHub, so each link in them has to name a file in the repository.
const guides = fileURLToPath(new URL("../src/content/docs/guide/", import.meta.url));
for (const name of readdirSync(guides).filter((entry) => entry.endsWith(".md"))) {
  for (const [, link] of read(join(guides, name)).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/.test(link)) continue;
    const path = link.split("#")[0];
    if (link.startsWith("/") || (path && !existsSync(join(guides, path)))) {
      broken.push(`guide/${name}: ${link}`);
    }
  }
}

if (broken.length > 0) {
  console.error(`Broken internal links:\n- ${broken.join("\n- ")}`);
  process.exit(1);
}
console.log(`Internal links resolve on ${pages.length} pages.`);
