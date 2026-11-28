import { test } from "node:test";
import assert from "node:assert/strict";
import { inferFormat, parseLatestVersion } from "./version.js";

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
