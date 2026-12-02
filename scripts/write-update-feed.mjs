// Writes latest.json, the launcher's update feed (NOV-161, README "Launcher
// self-update"), from the signed packages of a release build.
//
// Usage:
//   node scripts/write-update-feed.mjs --tag v0.2.0 --base-url https://<bucket public URL> \
//     [--windows <path>/NovaLauncher_0.2.0_x64-setup.exe] \
//     [--macos <path>/NovaLauncher_0.2.0_universal.app.tar.gz] \
//     [--notes "What changed"] [--out latest.json]
//
// Each package's signature is read from the .sig file next to it, which the
// Tauri bundler writes when TAURI_SIGNING_PRIVATE_KEY is set. The packages and
// latest.json are then uploaded to the base URL; the feed URL built into the
// app is <base URL>/latest.json. Exits 1 with a message on any error.
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { buildUpdateFeed } from "./update-feed-lib.js";

function packageOf(path) {
  if (!path) return undefined;
  return { file: basename(path), signature: readFileSync(`${path}.sig`, "utf8") };
}

try {
  const { values } = parseArgs({
    options: {
      tag: { type: "string" },
      "base-url": { type: "string" },
      windows: { type: "string" },
      macos: { type: "string" },
      notes: { type: "string" },
      out: { type: "string", default: "latest.json" },
    },
  });
  const feed = buildUpdateFeed({
    tag: values.tag,
    notes: values.notes,
    pubDate: new Date(),
    baseUrl: values["base-url"],
    windows: packageOf(values.windows),
    macos: packageOf(values.macos),
  });
  writeFileSync(values.out, `${JSON.stringify(feed, null, 2)}\n`);
  console.log(`Wrote ${values.out} for NovaLauncher ${feed.version}: ${Object.keys(feed.platforms).join(", ")}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
