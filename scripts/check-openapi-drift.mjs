// Fails when the committed OpenAPI document or generated client differ from a fresh regeneration.
// Compares file contents before and after, so it works on a dirty tree and in CI alike.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { exportAndGenerate, GENERATED_DIR, OPENAPI_FILE, ROOT } from "./lib.mjs";

function listFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

function snapshot() {
  const files = [OPENAPI_FILE, ...listFiles(GENERATED_DIR)];
  return new Map(
    files.map((file) => [
      relative(ROOT, file),
      // Hash with LF line endings: a Windows checkout (autocrlf) holds CRLF copies of LF files.
      createHash("sha256")
        .update(readFileSync(file, "utf8").replaceAll("\r\n", "\n"))
        .digest("hex"),
    ]),
  );
}

const before = snapshot();
exportAndGenerate();
const after = snapshot();

const drifted = [...new Set([...before.keys(), ...after.keys()])].filter(
  (file) => before.get(file) !== after.get(file),
);

if (drifted.length > 0) {
  console.error("OpenAPI drift detected. Run `pnpm export-openapi` and commit:");
  for (const file of drifted) console.error(`  ${file}`);
  process.exit(1);
}
console.log("OpenAPI document and generated client are up to date.");
