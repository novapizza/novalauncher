import { test } from "node:test";
import assert from "node:assert/strict";
import { feedBaseUrl, releaseBuildConfig, releaseVersion } from "./release-lib.js";

const feedUrl = "https://updates.example.com/latest.json";
const pubkey = "dW50cnVzdGVkIGNvbW1lbnQ6IHBsYWNlaG9sZGVyCg==";

const tauriConf = (version) => JSON.stringify({ productName: "NovaLauncher", version });
const cargoToml = (version) =>
  `[package]\nname = "novalauncher"\nversion = "${version}"\n\n[dependencies]\ntauri = { version = "=2.12.7" }\nsemver = "=1.0.28"\n`;

test("gives the release version when the tag matches tauri.conf.json and Cargo.toml", () => {
  assert.equal(releaseVersion({ tag: "v0.2.0", tauriConf: tauriConf("0.2.0"), cargoToml: cargoToml("0.2.0") }), "0.2.0");
  assert.equal(releaseVersion({ tag: "0.2.0", tauriConf: tauriConf("0.2.0"), cargoToml: cargoToml("0.2.0") }), "0.2.0");
});

test("refuses a tag that differs from the version in tauri.conf.json", () => {
  assert.throws(
    () => releaseVersion({ tag: "v0.2.0", tauriConf: tauriConf("0.1.0"), cargoToml: cargoToml("0.2.0") }),
    /src-tauri\/tauri\.conf\.json has version 0\.1\.0, but the tag v0\.2\.0 needs 0\.2\.0/,
  );
});

test("refuses a tag that differs from the [package] version in Cargo.toml", () => {
  assert.throws(
    () => releaseVersion({ tag: "v0.2.0", tauriConf: tauriConf("0.2.0"), cargoToml: cargoToml("0.1.0") }),
    /src-tauri\/Cargo\.toml has version 0\.1\.0, but the tag v0\.2\.0 needs 0\.2\.0/,
  );
});

test("names every file whose version differs", () => {
  assert.throws(
    () => releaseVersion({ tag: "v0.3.0", tauriConf: tauriConf("0.2.0"), cargoToml: cargoToml("0.1.0") }),
    (error) => /tauri\.conf\.json has version 0\.2\.0/.test(error.message) && /Cargo\.toml has version 0\.1\.0/.test(error.message),
  );
});

test("refuses a Cargo.toml without a [package] version", () => {
  const noVersion = `[package]\nname = "novalauncher"\n\n[dependencies]\nsemver = { version = "0.2.0" }\n`;
  assert.throws(
    () => releaseVersion({ tag: "v0.2.0", tauriConf: tauriConf("0.2.0"), cargoToml: noVersion }),
    /src-tauri\/Cargo\.toml has version undefined/,
  );
});

test("refuses a tauri.conf.json that is not JSON, naming the file", () => {
  assert.throws(
    () => releaseVersion({ tag: "v0.2.0", tauriConf: "{ version: ", cargoToml: cargoToml("0.2.0") }),
    /src-tauri\/tauri\.conf\.json is not valid JSON/,
  );
});

test("turns on bundling with signed updater packages and gives the bundler the feed and public key", () => {
  assert.deepEqual(releaseBuildConfig({ feedUrl: ` ${feedUrl}\n`, pubkey: `${pubkey}\n` }), {
    bundle: { active: true, createUpdaterArtifacts: true },
    plugins: { updater: { endpoints: [feedUrl], pubkey } },
  });
});

test("refuses a release build without a feed URL or public key, naming the missing secret", () => {
  for (const value of [undefined, "", "  \n"]) {
    assert.throws(() => releaseBuildConfig({ feedUrl: value, pubkey }), /NOVALAUNCHER_UPDATE_FEED_URL is not set/, String(value));
    assert.throws(() => releaseBuildConfig({ feedUrl, pubkey: value }), /NOVALAUNCHER_UPDATER_PUBKEY is not set/, String(value));
  }
});

test("refuses a feed URL that is not https", () => {
  for (const url of ["http://updates.example.com/latest.json", "updates.example.com/latest.json"]) {
    assert.throws(() => releaseBuildConfig({ feedUrl: url, pubkey }), /must be an https URL/, url);
  }
});

test("refuses a feed URL that is not <base URL>/latest.json", () => {
  for (const url of ["https://updates.example.com/", "https://updates.example.com/feed.json", "https://updates.example.com/latest.json/"]) {
    assert.throws(() => releaseBuildConfig({ feedUrl: url, pubkey }), /must end with \/latest\.json/, url);
  }
});

test("gives the folder of the feed as the base URL the packages are served from", () => {
  assert.equal(feedBaseUrl(`${feedUrl}\n`), "https://updates.example.com");
});

// The workflow uploads latest.json and the packages to the bucket root, so a
// feed URL with any other path would be compiled into the app but never served.
test("refuses a feed URL that is not at the root of its host", () => {
  for (const url of [
    "https://cdn.example.com/launcher/latest.json",
    "https://cdn.example.com//latest.json",
    "https://cdn.example.com/a/../latest.json",
  ]) {
    assert.throws(() => feedBaseUrl(url), /must be at the root of its host/, url);
    assert.throws(() => releaseBuildConfig({ feedUrl: url, pubkey }), /must be at the root of its host/, url);
  }
});

test("refuses to give a base URL for a feed URL that is missing, not https or not latest.json", () => {
  assert.throws(() => feedBaseUrl(undefined), /NOVALAUNCHER_UPDATE_FEED_URL is not set/);
  assert.throws(() => feedBaseUrl("http://updates.example.com/latest.json"), /must be an https URL/);
  assert.throws(() => feedBaseUrl("https://updates.example.com/feed.json"), /must end with \/latest\.json/);
});
