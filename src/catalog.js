// Turns novasuite's product list (novasuite src/lib/products.ts, read-only)
// into the launcher's catalog. Only the fields the launcher shows are kept.
import { inferFormat } from "./ui/version.js";

// Slug rule from NOV-002 "Injection safety"; the slug ends up in DOM ids and cache keys.
const SAFE_SLUG = /^[a-z0-9-]{1,40}$/;

export function toCatalog(products) {
  return products.filter((p) => SAFE_SLUG.test(p.slug)).map((p) => ({
    slug: p.slug,
    repo: toRepo(p.repo),
    name: p.name,
    group: p.group,
    badge: p.badge ?? null,
    blurb: p.blurb,
    short: p.short,
    platforms: p.platforms,
    launch: toLaunch(p.launch),
    version: toVersion(p.release),
    icon: toIcon(p),
  }));
}

// The app's repo in the novapizza GitHub organisation, for the News &
// Changelog page (NOV-116). It becomes part of a GitHub API URL path, so only
// a plain repo name is kept (the engine checks it again).
const SAFE_REPO = /^(?!\.)[A-Za-z0-9._-]{1,100}$/;
const toRepo = (repo) => (typeof repo === "string" && SAFE_REPO.test(repo) ? repo : null);

const isLaunchId =(value) => typeof value === "string" && value.length > 0 && value.length <= 100;

// OS ids novasuite reads from each app's build config. They are only compared
// with what the OS reports, never run, so a short plain string is enough.
// A product without usable ids keeps "missing" (NOV-002 gaps G1/G2).
function toLaunch(launch) {
  const result = { status: "known" };
  if (isLaunchId(launch?.mac?.bundleId)) result.mac = { bundleId: launch.mac.bundleId };
  const win = launch?.windows;
  if (isLaunchId(win?.appId) && isLaunchId(win?.productName)) {
    result.windows = { appId: win.appId, productName: win.productName };
  }
  return result.mac || result.windows ? result : { status: "missing" };
}

const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

// novasuite ships no icon files (NOV-002 gap G3): the launcher draws the icon
// from glyph + hue. Hue values go into CSS, so anything but a hex colour falls
// back to a monogram.
function toIcon(p) {
  const hue = p.hue ?? {};
  const colours = Object.values(hue);
  if (!p.glyph || colours.length === 0 || !colours.every((c) => HEX_COLOUR.test(c))) {
    return { monogram: p.name.charAt(0).toUpperCase() };
  }
  return { glyph: p.glyph, hue };
}

// novasuite only knows the latest version through a network manifest
// (NOV-002 gap G5). The launcher reads it after first paint, never before.
function toVersion(release) {
  if (!release) return { status: "unreleased" };
  // Only https manifests may be fetched later (NOV-002 "Injection safety").
  if (!release.baseUrl.startsWith("https://")) return { status: "unavailable" };
  const manifests = {};
  for (const [platform, file] of Object.entries(release.manifests)) {
    manifests[platform] = { url: joinUrl(release.baseUrl, file), format: release.format ?? inferFormat(file) };
  }
  return { status: "unchecked", manifests };
}

// Same join as novasuite's joinUrl (src/lib/products.ts).
function joinUrl(baseUrl, assetPath) {
  return `${baseUrl.replace(/\/+$/u, "")}/${assetPath.replace(/^\/+/, "")}`;
}
