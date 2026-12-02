import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const text = readFileSync(new URL("./tauri.conf.json", import.meta.url), "utf8");
const config = JSON.parse(text);

// The updater installs only an installer or app bundle (README "Launcher
// self-update"), so `tauri build` must make them.
test("bundling is on and makes the NSIS installer on Windows and the .app on macOS", () => {
  assert.equal(config.bundle.active, true);
  assert.deepEqual(config.bundle.targets, ["nsis", "app"]);
});

test("the bundler makes the signed updater packages and their .sig files", () => {
  assert.equal(config.bundle.createUpdaterArtifacts, true);
});

// The feed URL and public key are build-time values
// (NOVALAUNCHER_UPDATE_FEED_URL, NOVALAUNCHER_UPDATER_PUBKEY) and the signing
// key comes only from TAURI_SIGNING_PRIVATE_KEY: none of them is in the file.
test("tauri.conf.json holds no updater feed, key or signing secret", () => {
  assert.equal(config.plugins?.updater, undefined);
  assert.doesNotMatch(text, /pubkey|private|password|endpoints|untrusted comment/i);
});
