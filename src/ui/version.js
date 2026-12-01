// Reads the latest version out of a release manifest. The three formats and
// their parsing follow novasuite's src/lib/products.ts (inferManifestFormat,
// parseVersionFromYaml, parseAppcast, parseJsonManifest). Download URLs are
// not read: the install engine picks and checks the installer itself.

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

// Download size and release date of an electron-builder latest.yml (the
// manifest the install engine reads): { size, releaseDate }, each only when
// present and valid. The size is given only when `files:` lists one installer:
// with several, the engine picks one by architecture (src-tauri pick_entry),
// so which size applies is not known here. json and appcast give nothing.
export function parseReleaseInfo(text, format) {
  if (format !== "yaml") return {};
  let inFiles = false;
  let items = 0;
  const sizes = [];
  let date = null;
  for (const line of text.split(/\r?\n/)) {
    const body = line.trimStart();
    if (!body || body.startsWith("#")) continue;
    const item = body.startsWith("- ");
    const [key, value] = yamlKeyValue(item ? body.slice(2) : body);
    if (line.length === body.length && !item) {
      inFiles = key === "files" && value === "";
      if (key === "releaseDate") date = value;
      continue;
    }
    if (!inFiles) continue;
    if (item) items++;
    if (key === "size") sizes.push(value);
  }
  const info = {};
  const size = items === 1 && sizes.length === 1 && /^\d+$/.test(sizes[0]) ? Number(sizes[0]) : 0;
  if (Number.isSafeInteger(size) && size > 0) info.size = size;
  if (date && ISO_DATE.test(date) && !Number.isNaN(Date.parse(date))) info.releaseDate = new Date(date).toISOString();
  return info;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

// `key: value` with the value unquoted and a trailing ` #` comment removed.
function yamlKeyValue(body) {
  const colon = body.indexOf(":");
  if (colon === -1) return [null, null];
  const value = body.slice(colon + 1).split(" #")[0].trim();
  const quoted = value.match(/^(['"])(.*)\1$/);
  return [body.slice(0, colon).trim(), quoted ? quoted[2] : value];
}

const COMPARABLE_VERSION = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/i;

// Splits "v1.2.3-beta.1+5" into its numeric parts and its pre-release
// identifiers; build metadata after "+" has no say in which is newer. Anything
// else (empty, "2.x") gives null: it cannot be compared.
function parseVersion(version) {
  const match = typeof version === "string" ? version.match(COMPARABLE_VERSION) : null;
  if (!match) return null;
  return { parts: match[1].split(".").map(Number), pre: match[2] === undefined ? [] : match[2].split(".") };
}

// Semver precedence of two pre-release identifier lists, an empty list being a release.
function comparePre(a, b) {
  if (a.length === 0 || b.length === 0) return b.length - a.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined || b[i] === undefined) return a[i] === undefined ? -1 : 1;
    if (a[i] === b[i]) continue;
    const [x, y] = [/^\d+$/.test(a[i]), /^\d+$/.test(b[i])];
    if (x && y) return Number(a[i]) - Number(b[i]);
    if (x !== y) return x ? -1 : 1;
    return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

// True only when the catalog version is known to be newer than the installed
// one; a version that cannot be compared never offers an update.
export function isNewerVersion(latest, installed) {
  const a = parseVersion(latest);
  const b = parseVersion(installed);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
    const [x, y] = [a.parts[i] ?? 0, b.parts[i] ?? 0];
    if (x !== y) return x > y;
  }
  return comparePre(a.pre, b.pre) > 0;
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
