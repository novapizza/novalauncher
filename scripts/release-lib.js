// Checks and settings for the release workflow (.github/workflows/release.yml,
// README "Releasing the launcher").

// The version a release tag (v0.2.0 or 0.2.0) publishes. latest.json takes its
// version from the tag (write-update-feed.mjs), while the built app reports the
// one in tauri.conf.json; if they differed, installed copies would see the same
// update on every check. tauriConf, cargoToml: the text of those files.
export function releaseVersion({ tag, tauriConf, cargoToml }) {
  const version = String(tag ?? "").replace(/^v/, "");
  let conf;
  try {
    conf = JSON.parse(tauriConf);
  } catch (error) {
    throw new Error(`src-tauri/tauri.conf.json is not valid JSON: ${error.message}`);
  }
  // Only the [package] table's version: dependencies have versions too.
  const cargoPackage = String(cargoToml).split(/^\[/m).find((table) => table.startsWith("package]"));
  const found = {
    "src-tauri/tauri.conf.json": conf?.version,
    "src-tauri/Cargo.toml": cargoPackage?.match(/^version\s*=\s*"([^"]+)"/m)?.[1],
  };
  const wrong = Object.entries(found).filter(([, value]) => value !== version);
  if (wrong.length) {
    throw new Error(wrong.map(([file, value]) => `${file} has version ${value}, but the tag ${tag} needs ${version}.`).join("\n"));
  }
  return version;
}

// The configuration a release build merges over tauri.conf.json
// (`tauri build --config`): bundling on, with the updater packages and their
// .sig files, and plugins.updater for the bundler, the same overlay NovaQuire's
// release build uses (novapdf scripts/updater-config.mjs). The app sets
// plugins.updater itself at start from the same build-time values (NOV-161),
// so the two always agree.
// feedUrl, pubkey: the values of NOVALAUNCHER_UPDATE_FEED_URL and
// NOVALAUNCHER_UPDATER_PUBKEY.
export function releaseBuildConfig({ feedUrl, pubkey }) {
  const key = required("NOVALAUNCHER_UPDATER_PUBKEY", pubkey);
  return {
    bundle: { active: true, createUpdaterArtifacts: true },
    plugins: { updater: { endpoints: [checkedFeedUrl(feedUrl)], pubkey: key } },
  };
}

// The base URL the packages are served from: the feed URL's host. The
// workflow passes it to write-update-feed.mjs, so the feed and its packages
// come from one secret and cannot point at different places.
export function feedBaseUrl(feedUrl) {
  return checkedFeedUrl(feedUrl).slice(0, -"/latest.json".length);
}

// The trimmed value of a release secret, or an error naming it.
function required(name, value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) throw new Error(`${name} is not set: add it to the repository's GitHub secrets (README "Releasing the launcher").`);
  return trimmed;
}

// The feed lives at <base URL>/latest.json with the packages next to it
// (NOV-161, README "Feed location and format"), and the app refuses any feed
// that is not HTTPS. The workflow uploads to the bucket root, so the base URL
// must be the host alone: a feed under a folder would never be served.
function checkedFeedUrl(feedUrl) {
  const url = required("NOVALAUNCHER_UPDATE_FEED_URL", feedUrl);
  if (!url.startsWith("https://")) throw new Error(`NOVALAUNCHER_UPDATE_FEED_URL must be an https URL, not ${url}.`);
  if (!url.endsWith("/latest.json")) throw new Error(`NOVALAUNCHER_UPDATE_FEED_URL must end with /latest.json, not ${url}.`);
  if (!/^https:\/\/[^/?#]+\/latest\.json$/.test(url)) {
    throw new Error(`NOVALAUNCHER_UPDATE_FEED_URL must be at the root of its host (https://<host>/latest.json), not ${url}.`);
  }
  return url;
}
