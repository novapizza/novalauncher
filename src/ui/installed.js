// Finds which Nova products are installed. The shell lists installed programs
// (on Windows, the Uninstall registry entries; on macOS, the .app bundles in
// /Applications and ~/Applications) after first paint; they are matched here
// with novasuite's launch ids: the Windows product name, or the macOS bundle
// id. The result is cached so the next start shows the installed state in its
// first frame, then checked again.
import { isSafeVersion } from "./version.js";

const CACHE_KEY = "novalauncher.installed.v1";
const SAFE_SLUG = /^[a-z0-9-]{1,40}$/;

// Windows product names an app has shipped under, by slug, for a rename the
// novasuite snapshot does not follow. NovaPDF ships as NovaQuire since novapdf
// 0.2.2 (novapizza/novapdf#21); its installer lists the app under its product
// name, and updating removes the entry under the other name.
const WINDOWS_PRODUCT_NAMES = { novapdf: ["NovaPDF", "NovaQuire"] };

// Apps the launcher installs on Windows from a portable zip, by slug, with the
// name the shell lists their install folder under (the `Portable` folder in
// PRODUCTS, src-tauri/src/install/mod.rs). They write no Uninstall entry and
// novasuite has no Windows launch ids for them, so the shell looks in
// %LOCALAPPDATA%\Programs itself, and Launch starts the program there (NOV-190).
export const WINDOWS_PORTABLE_NAMES = { novakey: "NovaKey" };

const isText = (value) => typeof value === "string";
const cleanVersion = (version) => (isSafeVersion(version) ? version : "");

// An installer lists the app under its product name, alone ("NovaPad") or
// followed by its version ("NovaPad 1.6.18"). A longer name is another program.
function isProgramOf(displayName, productName) {
  if (displayName === productName) return true;
  const prefix = `${productName} `;
  const rest = displayName.slice(prefix.length);
  return displayName.startsWith(prefix) && /^[0-9]/.test(rest) && isSafeVersion(rest);
}

// programs: [DisplayName, DisplayVersion, InstallLocation, bundle id] entries
// from the shell. On macOS they are [CFBundleName, CFBundleShortVersionString,
// path of the .app, CFBundleIdentifier]; Windows has no bundle id (""). A
// portable app's folder comes as [folder name, its program's version, folder, ""].
// platform: "windows", "mac", … (refresh.js platformFromUserAgent); the
// portable folder names are matched only on Windows.
export function detectInstalled(products, programs, platform) {
  const entries = (Array.isArray(programs) ? programs : []).filter(
    (entry) => Array.isArray(entry) && entry.length === 4 && entry.every(isText),
  );
  const installed = {};
  for (const p of products) {
    const productName = p.launch.windows?.productName;
    const bundleId = p.launch.mac?.bundleId;
    const renamed = Object.hasOwn(WINDOWS_PRODUCT_NAMES, p.slug) ? WINDOWS_PRODUCT_NAMES[p.slug] : [];
    const names = productName ? [productName, ...renamed] : [];
    // Only on Windows can an entry be the portable folder. On macOS an app
    // without CFBundleIdentifier also comes with "" as its id, so NovaKey is
    // matched there by its bundle id alone.
    const portable =
      platform === "windows" && Object.hasOwn(WINDOWS_PORTABLE_NAMES, p.slug) ? WINDOWS_PORTABLE_NAMES[p.slug] : null;
    const match = entries.find(
      ([name, , , id]) =>
        (bundleId && id === bundleId) ||
        names.some((known) => isProgramOf(name, known)) ||
        (portable !== null && id === "" && isProgramOf(name, portable)),
    );
    if (match) installed[p.slug] = { version: cleanVersion(match[1]), location: match[2] };
  }
  return installed;
}

export function loadInstalledCache(storage) {
  let stored;
  try {
    stored = JSON.parse(storage.getItem(CACHE_KEY) ?? "{}");
  } catch {
    return {}; // A corrupt cache only costs one detection.
  }
  const cache = {};
  for (const [slug, entry] of Object.entries(stored ?? {})) {
    if (!SAFE_SLUG.test(slug) || typeof entry !== "object" || entry === null) continue;
    cache[slug] = { version: cleanVersion(entry.version), location: isText(entry.location) ? entry.location : "" };
  }
  return cache;
}

export function saveInstalledCache(storage, installed) {
  storage.setItem(CACHE_KEY, JSON.stringify(installed));
}
