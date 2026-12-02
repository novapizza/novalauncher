import { test } from "node:test";
import assert from "node:assert/strict";
import { buildUpdateFeed } from "./update-feed-lib.js";

const base = "https://updates.example.com";
const windows = { file: "NovaLauncher_0.2.0_x64-setup.exe", signature: "c2lnLXdpbg==\n" };
const macos = { file: "NovaLauncher_0.2.0_universal.app.tar.gz", signature: "c2lnLW1hYw==" };
const pubDate = new Date("2026-12-02T10:00:00Z");

test("writes the Tauri static feed with the Windows installer and the universal macOS app", () => {
  const feed = buildUpdateFeed({ tag: "v0.2.0", notes: "Faster start", pubDate, baseUrl: base, windows, macos });

  assert.deepEqual(feed, {
    version: "0.2.0",
    notes: "Faster start",
    pub_date: "2026-12-02T10:00:00.000Z",
    platforms: {
      "windows-x86_64": { url: `${base}/NovaLauncher_0.2.0_x64-setup.exe`, signature: "c2lnLXdpbg==" },
      "darwin-aarch64": { url: `${base}/NovaLauncher_0.2.0_universal.app.tar.gz`, signature: "c2lnLW1hYw==" },
      "darwin-x86_64": { url: `${base}/NovaLauncher_0.2.0_universal.app.tar.gz`, signature: "c2lnLW1hYw==" },
    },
  });
});

test("takes a tag with or without the leading v, and keeps a pre-release", () => {
  assert.equal(buildUpdateFeed({ tag: "0.2.0", pubDate, baseUrl: base, windows }).version, "0.2.0");
  assert.equal(buildUpdateFeed({ tag: "v1.0.0-beta.2", pubDate, baseUrl: base, windows }).version, "1.0.0-beta.2");
});

test("refuses a tag that is not a version", () => {
  for (const tag of ["", "latest", "v1.2", "1.2.3.4", "v01.2.3", undefined]) {
    assert.throws(() => buildUpdateFeed({ tag, pubDate, baseUrl: base, windows }), /not a version/, String(tag));
  }
});

test("uses NovaLauncher and the version as notes when none are given", () => {
  for (const notes of [undefined, "", "  "]) {
    assert.equal(buildUpdateFeed({ tag: "v0.2.0", notes, pubDate, baseUrl: base, windows }).notes, "NovaLauncher 0.2.0");
  }
});

test("drops trailing slashes of the base URL", () => {
  const feed = buildUpdateFeed({ tag: "v0.2.0", pubDate, baseUrl: `${base}//`, windows });
  assert.equal(feed.platforms["windows-x86_64"].url, `${base}/NovaLauncher_0.2.0_x64-setup.exe`);
});

test("refuses a base URL that is not https", () => {
  for (const baseUrl of ["http://updates.example.com", "updates.example.com", "", undefined]) {
    assert.throws(() => buildUpdateFeed({ tag: "v0.2.0", pubDate, baseUrl, windows }), /https/, String(baseUrl));
  }
});

test("lists only the platforms that have a package", () => {
  assert.deepEqual(Object.keys(buildUpdateFeed({ tag: "v0.2.0", pubDate, baseUrl: base, windows }).platforms), ["windows-x86_64"]);
  assert.deepEqual(Object.keys(buildUpdateFeed({ tag: "v0.2.0", pubDate, baseUrl: base, macos }).platforms), [
    "darwin-aarch64",
    "darwin-x86_64",
  ]);
});

test("refuses a feed without any package", () => {
  assert.throws(() => buildUpdateFeed({ tag: "v0.2.0", pubDate, baseUrl: base }), /no package/);
});

test("refuses a package without a signature", () => {
  for (const signature of [undefined, "", " \n"]) {
    assert.throws(
      () => buildUpdateFeed({ tag: "v0.2.0", pubDate, baseUrl: base, windows: { ...windows, signature } }),
      /signature/,
    );
  }
});

test("refuses a package of the wrong type or with an unsafe file name", () => {
  const cases = [
    { windows: { ...windows, file: "NovaLauncher_0.2.0_x64_en-US.msi" } },
    { windows: { ...windows, file: "../NovaLauncher-setup.exe" } },
    { windows: { ...windows, file: "Nova Launcher setup.exe" } },
    { macos: { ...macos, file: "NovaLauncher.dmg" } },
    { macos: { ...macos, file: "sub/NovaLauncher.app.tar.gz" } },
  ];
  for (const packages of cases) {
    assert.throws(() => buildUpdateFeed({ tag: "v0.2.0", pubDate, baseUrl: base, ...packages }), /file name/, JSON.stringify(packages));
  }
});

test("refuses a missing or invalid publish date", () => {
  for (const date of [undefined, new Date("nope")]) {
    assert.throws(() => buildUpdateFeed({ tag: "v0.2.0", pubDate: date, baseUrl: base, windows }), /date/);
  }
});
