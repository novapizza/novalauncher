// Reads the latest version out of a release manifest. The three formats and
// their parsing follow novasuite's src/lib/products.ts (inferManifestFormat,
// parseVersionFromYaml, parseAppcast, parseJsonManifest); only the version is
// needed here, so download URLs are not read.

// A version is shown in the UI, so anything but a plain version string is refused.
const SAFE_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/;

export function inferFormat(manifestName) {
  if (/\.xml$/i.test(manifestName)) return "appcast";
  if (/\.json$/i.test(manifestName)) return "json";
  return "yaml";
}

export function isSafeVersion(version) {
  return typeof version === "string" && SAFE_VERSION.test(version);
}

export function parseLatestVersion(text, format) {
  const version = readVersion(text, format);
  return isSafeVersion(version) ? version : null;
}

function readVersion(text, format) {
  if (format === "appcast") {
    const match = text.match(/<sparkle:shortVersionString>([^<]+)<\/sparkle:shortVersionString>/i);
    return match ? match[1].trim() : null;
  }
  if (format === "json") {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return null; // A broken manifest has no version; the caller reports it as failed.
    }
    const raw = data && typeof data.version === "string" ? data.version.trim() : "";
    return raw ? raw.replace(/^v/i, "") : null;
  }
  const match = text.match(/^\s*version\s*:\s*['"]?([^'"#\r\n]+?)['"]?\s*(?:#.*)?$/im);
  return match ? match[1].trim() : null;
}
