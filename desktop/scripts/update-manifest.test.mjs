import assert from "node:assert/strict";
import { test } from "node:test";

import { finalize, makeFragment } from "./update-manifest.mjs";

const frag = (platform, extra = {}) => ({
  platform,
  version: "0.1.0",
  url: `https://example.test/${platform}/Studiolo_0.1.0-setup`,
  signature: Buffer.from(`sig-${platform}`).toString("base64"),
  ...extra,
});
const run = (fragments, platforms = ["windows-x86_64", "linux-x86_64"]) =>
  finalize({ version: "0.1.0", platforms, fragments, pubDate: "2026-12-02T00:00:00Z" });

test("merges every platform into one manifest, in the declared order", () => {
  const manifest = run([frag("linux-x86_64"), frag("windows-x86_64")]);
  assert.deepEqual(Object.keys(manifest.platforms), ["windows-x86_64", "linux-x86_64"]);
  assert.equal(
    manifest.platforms["windows-x86_64"].signature,
    Buffer.from("sig-windows-x86_64").toString("base64"),
  );
  assert.equal(manifest.version, "0.1.0");
});

test("rejects a missing platform", () => {
  assert.throws(() => run([frag("windows-x86_64")]), /missing platforms: linux-x86_64/);
});

test("rejects a duplicate platform", () => {
  assert.throws(
    () => run([frag("windows-x86_64"), frag("windows-x86_64"), frag("linux-x86_64")]),
    /duplicate platform windows-x86_64/,
  );
});

test("rejects an unexpected platform", () => {
  assert.throws(
    () => run([frag("windows-x86_64"), frag("linux-x86_64"), frag("darwin-aarch64")]),
    /unexpected platform darwin-aarch64/,
  );
});

test("rejects a fragment from another release version", () => {
  assert.throws(
    () =>
      run([
        frag("windows-x86_64", { version: "0.0.9", url: "https://example.test/0.0.9/setup.exe" }),
        frag("linux-x86_64"),
      ]),
    /does not match release 0.1.0/,
  );
});

test("rejects a url without the release version and a non-base64 signature", () => {
  assert.throws(
    () => makeFragment(frag("windows-x86_64", { url: "https://example.test/latest/setup.exe" })),
    /release version/,
  );
  assert.throws(
    () => makeFragment(frag("windows-x86_64", { signature: "not base64!" })),
    /base64/,
  );
});

test("rejects unsigned and non-https fragments", () => {
  assert.throws(() => makeFragment(frag("windows-x86_64", { signature: "  " })), /unsigned/);
  assert.throws(
    () => makeFragment(frag("windows-x86_64", { url: "http://example.test/x" })),
    /https/,
  );
});
