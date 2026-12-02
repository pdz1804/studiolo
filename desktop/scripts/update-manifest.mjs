// Update manifest tooling. Platform jobs each emit one immutable fragment (`fragment`); a single
// finalizer (`finalize`) validates the whole platform matrix and writes the one merged latest.json
// the updater reads. It refuses missing, duplicate, mismatched or unsigned entries, so a release
// can never publish a manifest that strands some platform.
//
//   node update-manifest.mjs fragment --platform windows-x86_64 --version 0.1.0 \
//        --url https://.../Studiolo_0.1.0_x64-setup.exe --signature-file ...setup.exe.sig --out frag.json
//   node update-manifest.mjs finalize --version 0.1.0 --platforms windows-x86_64,linux-x86_64 \
//        --dir fragments --out latest.json [--notes "text"]

import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
// A minisign signature file is base64 text.
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Build one platform's fragment, validating each field. */
export function makeFragment({ platform, version, url, signature }) {
  if (!platform) throw new Error("fragment: platform is required");
  if (!SEMVER.test(version ?? "")) throw new Error(`fragment: bad version ${version}`);
  if (!/^https:\/\//.test(url ?? "")) throw new Error(`fragment ${platform}: url must be https`);
  if (!url.includes(version)) {
    throw new Error(`fragment ${platform}: url does not contain the release version ${version}`);
  }
  const sig = signature?.trim() ?? "";
  if (!sig) throw new Error(`fragment ${platform}: signature is empty (unsigned)`);
  if (!BASE64.test(sig)) throw new Error(`fragment ${platform}: signature is not base64`);
  return { platform, version, url, signature: sig };
}

/** Merge fragments into the updater manifest; throws on any matrix violation. */
export function finalize({ version, platforms, fragments, notes = "", pubDate }) {
  if (!SEMVER.test(version ?? "")) throw new Error(`finalize: bad version ${version}`);
  if (!platforms?.length) throw new Error("finalize: the expected platform list is empty");
  const expected = new Set(platforms);
  if (expected.size !== platforms.length) throw new Error("finalize: duplicate expected platform");

  const merged = {};
  for (const raw of fragments) {
    const fragment = makeFragment(raw);
    if (fragment.version !== version) {
      throw new Error(
        `${fragment.platform}: version ${fragment.version} does not match release ${version}`,
      );
    }
    if (!expected.has(fragment.platform)) {
      throw new Error(`unexpected platform ${fragment.platform}`);
    }
    if (merged[fragment.platform]) throw new Error(`duplicate platform ${fragment.platform}`);
    merged[fragment.platform] = { signature: fragment.signature, url: fragment.url };
  }
  const missing = platforms.filter((platform) => !merged[platform]);
  if (missing.length) throw new Error(`missing platforms: ${missing.join(", ")}`);

  const ordered = Object.fromEntries(platforms.map((platform) => [platform, merged[platform]]));
  return { version, notes, pub_date: pubDate ?? new Date().toISOString(), platforms: ordered };
}

function readFragments(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")));
}

/** Write to a temp file in the same folder, then rename: readers never see a partial file. */
function writeAtomic(path, text) {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, path);
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
      throw new Error(`bad arguments near ${argv[i]}`);
    }
    args[argv[i].slice(2)] = argv[i + 1];
  }
  return args;
}

function main(argv) {
  const [command, ...rest] = argv;
  const args = parseArgs(rest);
  if (command === "fragment") {
    const signature = readFileSync(args["signature-file"], "utf8");
    const fragment = makeFragment({ ...args, signature });
    writeAtomic(args.out, `${JSON.stringify(fragment, null, 2)}\n`);
  } else if (command === "finalize") {
    const manifest = finalize({
      version: args.version,
      platforms: (args.platforms ?? "").split(",").filter(Boolean),
      fragments: readFragments(args.dir),
      notes: args.notes ?? "",
    });
    writeAtomic(args.out, `${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    throw new Error("usage: update-manifest.mjs fragment|finalize ...");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`update-manifest: ${error.message}`);
    process.exit(1);
  }
}
