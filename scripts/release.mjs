// Steps of the release workflow (.github/workflows/release.yml, README
// "Releasing the launcher"). Run from the repository root:
//
//   node scripts/release.mjs version <tag>
//     Prints the version the tag publishes. Fails unless it equals the
//     version in src-tauri/tauri.conf.json and src-tauri/Cargo.toml.
//   node scripts/release.mjs build-config <out.json>
//     Writes the config a release build merges over tauri.conf.json, from
//     NOVALAUNCHER_UPDATE_FEED_URL and NOVALAUNCHER_UPDATER_PUBKEY.
//   node scripts/release.mjs base-url
//     Prints the base URL the packages are served from (the host of
//     NOVALAUNCHER_UPDATE_FEED_URL, which must be https://<host>/latest.json).
//
// Never prints a secret. Exits 1 with a message on any error.
import { readFileSync, writeFileSync } from "node:fs";
import { feedBaseUrl, releaseBuildConfig, releaseVersion } from "./release-lib.js";

const [command, arg] = process.argv.slice(2);

try {
  if (command === "version" && arg) {
    const version = releaseVersion({
      tag: arg,
      tauriConf: readFileSync("src-tauri/tauri.conf.json", "utf8"),
      cargoToml: readFileSync("src-tauri/Cargo.toml", "utf8"),
    });
    console.log(version);
  } else if (command === "build-config" && arg) {
    const config = releaseBuildConfig({
      feedUrl: process.env.NOVALAUNCHER_UPDATE_FEED_URL,
      pubkey: process.env.NOVALAUNCHER_UPDATER_PUBKEY,
    });
    writeFileSync(arg, `${JSON.stringify(config, null, 2)}\n`);
    console.log(`Wrote the release build config to ${arg}`);
  } else if (command === "base-url") {
    console.log(feedBaseUrl(process.env.NOVALAUNCHER_UPDATE_FEED_URL));
  } else {
    throw new Error("Usage: node scripts/release.mjs version <tag> | build-config <out.json> | base-url");
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
