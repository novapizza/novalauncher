// Finds which Nova products are installed. The shell lists installed programs
// (on Windows, the Uninstall registry entries) after first paint; they are
// matched here with novasuite's launch ids. The result is cached so the next
// start shows the installed state in its first frame, then checked again.
import { isSafeVersion } from "./version.js";

const CACHE_KEY = "novalauncher.installed.v1";
const SAFE_SLUG = /^[a-z0-9-]{1,40}$/;

// Windows product names an app has shipped under, by slug, for a rename the
// novasuite snapshot does not follow. NovaPDF ships as NovaQuire since novapdf
// 0.2.2 (novapizza/novapdf#21); its installer lists the app under its product
// name, and updating removes the entry under the other name.
const WINDOWS_PRODUCT_NAMES = { novapdf: ["NovaPDF", "NovaQuire"] };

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

// programs: [DisplayName, DisplayVersion, InstallLocation] entries from the shell.
export function detectInstalled(products, programs) {
  const entries = (Array.isArray(programs) ? programs : []).filter(
    (entry) => Array.isArray(entry) && entry.length === 3 && entry.every(isText),
  );
  const installed = {};
  for (const p of products) {
    const productName = p.launch.windows?.productName;
    if (!productName) continue;
    const renamed = Object.hasOwn(WINDOWS_PRODUCT_NAMES, p.slug) ? WINDOWS_PRODUCT_NAMES[p.slug] : [];
    const names = [productName, ...renamed];
    const match = entries.find(([name]) => names.some((known) => isProgramOf(name, known)));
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
