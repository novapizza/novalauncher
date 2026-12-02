// Builds latest.json, the feed the launcher checks for its own updates
// (NOV-161, README "Launcher self-update"). Same shape as NovaQuire's feed:
// Tauri's static update format, read by tauri-plugin-updater.

// x.y.z with an optional pre-release and build, no leading zeros (semver).
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const SAFE_FILE = /^[A-Za-z0-9._-]+$/;

// Feed key(s) and the package each OS installs: the NSIS installer on Windows,
// the universal .app bundle (both Mac architectures) on macOS.
const PACKAGES = {
  windows: { keys: ["windows-x86_64"], suffix: ".exe", kind: "an NSIS .exe" },
  macos: { keys: ["darwin-aarch64", "darwin-x86_64"], suffix: ".app.tar.gz", kind: "an .app.tar.gz" },
};

// tag: the release tag (v0.2.0 or 0.2.0). notes: release notes (optional).
// pubDate: a Date. baseUrl: the https folder the packages are served from.
// windows, macos: { file, signature } of each package that exists; file is
// the file name in baseUrl, signature the text of the bundler's .sig file.
// Throws with a readable message on any invalid input.
export function buildUpdateFeed({ tag, notes, pubDate, baseUrl, windows, macos }) {
  const version = String(tag ?? "").replace(/^v/, "");
  if (!VERSION.test(version)) throw new Error(`The release tag ${JSON.stringify(tag)} is not a version (x.y.z).`);
  if (typeof baseUrl !== "string" || !baseUrl.startsWith("https://")) {
    throw new Error(`The base URL must be an https URL, not ${JSON.stringify(baseUrl)}.`);
  }
  if (!(pubDate instanceof Date) || Number.isNaN(pubDate.getTime())) throw new Error("The publish date is missing or invalid.");
  const base = baseUrl.replace(/\/+$/, "");

  const platforms = {};
  for (const [os, pkg] of Object.entries({ windows, macos })) {
    if (!pkg) continue;
    const { keys, suffix, kind } = PACKAGES[os];
    if (!SAFE_FILE.test(pkg.file ?? "") || !pkg.file.endsWith(suffix)) {
      throw new Error(`The ${os} package file name ${JSON.stringify(pkg.file)} must be ${kind} named with [A-Za-z0-9._-] only.`);
    }
    const signature = String(pkg.signature ?? "").trim();
    if (!signature) throw new Error(`The ${os} package ${pkg.file} has no signature.`);
    for (const key of keys) platforms[key] = { url: `${base}/${pkg.file}`, signature };
  }
  if (Object.keys(platforms).length === 0) throw new Error("The feed has no package: give a Windows or macOS package.");

  return {
    version,
    notes: notes?.trim() || `NovaLauncher ${version}`,
    pub_date: pubDate.toISOString(),
    platforms,
  };
}
