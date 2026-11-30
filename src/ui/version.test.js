import { test } from "node:test";
import assert from "node:assert/strict";
import { inferFormat, isNewerVersion, parseLatestVersion } from "./version.js";

test("infers the manifest format from its file name like novasuite", () => {
  assert.equal(inferFormat("appcast.xml"), "appcast");
  assert.equal(inferFormat("latest.JSON"), "json");
  assert.equal(inferFormat("latest-mac.yml"), "yaml");
});

test("reads the version of an electron-builder yaml manifest", () => {
  const yaml = "version: 2.4.1\nfiles:\n  - url: NovaPad-2.4.1.dmg\n";

  assert.equal(parseLatestVersion(yaml, "yaml"), "2.4.1");
});

test("reads the short version string of a Sparkle appcast", () => {
  const xml = "<item><sparkle:shortVersionString>1.5.0</sparkle:shortVersionString></item>";

  assert.equal(parseLatestVersion(xml, "appcast"), "1.5.0");
});

test("reads a json manifest version without its leading v", () => {
  assert.equal(parseLatestVersion('{"version":"v0.9.0","platforms":{}}', "json"), "0.9.0");
});

test("returns no version for a json manifest that does not parse", () => {
  assert.equal(parseLatestVersion("{not json", "json"), null);
});

test("returns no version when the manifest has none", () => {
  assert.equal(parseLatestVersion("files: []\n", "yaml"), null);
});

test("refuses a version that is not a plain version string", () => {
  assert.equal(parseLatestVersion("version: 1.0<img src=x>\n", "yaml"), null);
});

test("a catalog version is newer when a part is numerically higher", () => {
  assert.equal(isNewerVersion("1.6.19", "1.6.18"), true);
  assert.equal(isNewerVersion("1.7.0", "1.6.18"), true);
  assert.equal(isNewerVersion("2.0.0", "1.9.9"), true);
  assert.equal(isNewerVersion("1.10.0", "1.9.0"), true);
});

test("a catalog version is not newer when it is the same or older", () => {
  assert.equal(isNewerVersion("1.6.18", "1.6.18"), false);
  assert.equal(isNewerVersion("1.6.18", "1.7.0"), false);
});

test("missing trailing parts count as zero, as Windows records four-part versions", () => {
  assert.equal(isNewerVersion("1.6.18", "1.6.18.0"), false);
  assert.equal(isNewerVersion("1.6.18.1", "1.6.18"), true);
});

test("a leading v on either version is ignored", () => {
  assert.equal(isNewerVersion("v1.7.0", "1.6.18"), true);
  assert.equal(isNewerVersion("1.6.18", "v1.6.18"), false);
});

test("a release is newer than its pre-releases, and pre-releases compare like semver", () => {
  assert.equal(isNewerVersion("2.0.0", "2.0.0-beta.1"), true);
  assert.equal(isNewerVersion("2.0.0-beta.1", "2.0.0"), false);
  assert.equal(isNewerVersion("2.0.0-beta.2", "2.0.0-beta.1"), true);
  assert.equal(isNewerVersion("2.0.0-beta.10", "2.0.0-beta.9"), true);
  assert.equal(isNewerVersion("2.0.0-beta", "2.0.0-alpha"), true);
  assert.equal(isNewerVersion("2.0.0-alpha.beta", "2.0.0-alpha.1"), true);
  assert.equal(isNewerVersion("2.0.0-alpha.1", "2.0.0-alpha"), true);
  assert.equal(isNewerVersion("2.0.0-beta.1", "1.9.0"), true);
  assert.equal(isNewerVersion("2.0.0-beta.1", "2.0.0-beta.1"), false);
});

test("build metadata after + does not make a version newer", () => {
  assert.equal(isNewerVersion("1.0.0+5", "1.0.0"), false);
  assert.equal(isNewerVersion("1.0.0-beta+5", "1.0.0-beta"), false);
  assert.equal(isNewerVersion("1.0.1+5", "1.0.0+9"), true);
});

test("offers no update when either version is unknown or not a plain numeric version", () => {
  for (const [latest, installed] of [
    ["1.7.0", ""],
    ["", "1.6.18"],
    [null, "1.6.18"],
    ["1.7.0", undefined],
    ["2.x", "1.6.18"],
    ["1.7.0", "1.6.x"],
    ["latest", "1.6.18"],
    ["1..0", "0.9"],
    ["1.7.0-", "1.6.0"],
  ]) {
    assert.equal(isNewerVersion(latest, installed), false, `${latest} vs ${installed}`);
  }
});
