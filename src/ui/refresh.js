// Latest versions are network-only in novasuite (NOV-002 gap G5). They are
// fetched after first paint, never before, and cached so the next launch shows
// them in its first frame (stale-while-revalidate, NOV-004 rec. 1).
import { isSafeVersion, parseLatestVersion } from "./version.js";

const CACHE_KEY = "novalauncher.versions.v1";
const SAFE_SLUG = /^[a-z0-9-]{1,40}$/;

export function platformFromUserAgent(userAgent) {
  if (/Windows NT/.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X/.test(userAgent)) return "mac";
  if (/X11|Linux/.test(userAgent) && !/Android/.test(userAgent)) return "linux";
  return null;
}

export async function refreshVersions(products, { platform, fetchText }) {
  const due = products.filter((p) => p.version.status === "unchecked" && p.version.manifests[platform]);
  const results = await Promise.all(
    due.map(async (p) => {
      const manifest = p.version.manifests[platform];
      try {
        return parseLatestVersion(await fetchText(manifest.url), manifest.format);
      } catch {
        return null; // Offline or blocked: reported as failed, the cached version stays.
      }
    }),
  );
  const versions = {};
  const failed = [];
  due.forEach((p, i) => {
    if (results[i]) versions[p.slug] = results[i];
    else failed.push(p.slug);
  });
  return { versions, failed };
}

export function loadVersionCache(storage) {
  let stored;
  try {
    stored = JSON.parse(storage.getItem(CACHE_KEY) ?? "{}");
  } catch {
    return {}; // A corrupt cache only costs one refresh.
  }
  const cache = {};
  for (const [slug, version] of Object.entries(stored ?? {})) {
    if (SAFE_SLUG.test(slug) && isSafeVersion(version)) {
      cache[slug] = version;
    }
  }
  return cache;
}

export function saveVersionCache(storage, cache) {
  storage.setItem(CACHE_KEY, JSON.stringify(cache));
}
