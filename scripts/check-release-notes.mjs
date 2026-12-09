// Every app version ships with release notes: docs/releases/v<version>.md, where <version> is the
// one in desktop/src-tauri/tauri.conf.json. Fails when the file is missing, still a placeholder,
// or has no list of changes, so a version bump cannot be pushed or released without notes.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";

const version = JSON.parse(
  readFileSync(join(ROOT, "desktop", "src-tauri", "tauri.conf.json"), "utf8"),
).version;
const relative = `docs/releases/v${version}.md`;
const file = join(ROOT, relative);

function fail(reason) {
  console.error(`Release notes for v${version}: ${reason}`);
  console.error(`Write ${relative} (see docs/releases/README.md for the shape).`);
  process.exit(1);
}

if (!existsSync(file)) fail("missing");
const text = readFileSync(file, "utf8");
if (!text.startsWith(`# Studiolo v${version}`))
  fail(`the first line must be "# Studiolo v${version}"`);
if (/\b(TODO|TBD)\b/.test(text)) fail("still has a TODO or TBD");
if (!/^- \S/m.test(text)) fail("no change listed (one '- ' line per change)");
console.log(`Release notes for v${version} are in ${relative}.`);
