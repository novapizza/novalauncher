// Latest versions are network-only in novasuite (NOV-002 gap G5). They are
// fetched after first paint, never before, and cached so the next launch shows
// them in its first frame (stale-while-revalidate, NOV-004 rec. 1).
import { isSafeVersion, parseLatestVersion, parseReleaseInfo } from "./version.js";

const CACHE_KEY = "novalauncher.versions.v1";
const SAFE_SLUG = /^[a-z0-9-]{1,40}$/;

export function platformFromUserAgent(userAgent) {
  if (/Windows NT/.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X/.test(userAgent)) return "mac";
  if (/X11|Linux/.test(userAgent) && !/Android/.test(userAgent)) return "linux";
  return null;
}

// Reads a response body as UTF-8 text, never holding more than maxBytes of it:
// a too-large Content-Length is refused before reading, and the stream is
// cancelled as soon as the bytes read pass the cap (NOV-002: cap the response).
export async function readCappedText(response, maxBytes) {
  const tooLarge = () => new Error(`manifest too large: over ${maxBytes} bytes`);
  if (Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function refreshVersions(products, options) {
  const { versions, failed } = await refreshManifests(products, options);
  return { versions, failed };
}

// Like refreshVersions, and also each manifest's download size and release
// date (parseReleaseInfo) for the apps whose version was read.
export async function refreshManifests(products, { platform, fetchText }) {
  const due = products.filter((p) => p.version.status === "unchecked" && p.version.manifests[platform]);
  const results = await Promise.all(
    due.map(async (p) => {
      const manifest = p.version.manifests[platform];
      try {
        const text = await fetchText(manifest.url);
        return { version: parseLatestVersion(text, manifest.format), release: parseReleaseInfo(text, manifest.format) };
      } catch {
        return {}; // Offline or blocked: reported as failed, the cached version stays.
      }
    }),
  );
  const versions = {};
  const releases = {};
  const failed = [];
  due.forEach((p, i) => {
    const { version, release } = results[i];
    if (!version) return failed.push(p.slug);
    versions[p.slug] = version;
    if (Object.keys(release).length) releases[p.slug] = release;
  });
  return { versions, releases, failed };
}

// Release data after a later refreshManifests result: an app whose version was
// read takes the new data (or none), any other keeps what was read before.
export function mergeReleases(previous, { versions, releases }) {
  const merged = { ...previous };
  for (const slug of Object.keys(versions)) {
    if (Object.hasOwn(releases, slug)) merged[slug] = releases[slug];
    else delete merged[slug];
  }
  return merged;
}

// How long latest versions read from the manifests are used before a window
// shown again reads them again (NOV-106).
export const VERSION_MAX_AGE_MS = 15 * 60 * 1000;

// read: reads the latest versions. refreshIfStale(): reads them unless the
// last read started less than maxAge ago; then it gives that read's promise.
export function createVersionRefresher(read, { now = Date.now, maxAge = VERSION_MAX_AGE_MS } = {}) {
  let lastRead = null;
  let lastResult = null;
  return {
    refreshIfStale() {
      if (lastRead !== null && now() - lastRead < maxAge) return lastResult;
      lastRead = now();
      lastResult = (async () => read())();
      return lastResult;
    },
  };
}

// What main.js runs when the window gets focus or becomes visible again. The
// window only hides when closed and the launcher stays in the tray, so this
// looks up installed apps and re-reads the latest versions once they are
// stale (NOV-106). A re-read that fails is only logged.
export function createWindowShownHandler({ detect, versionRefresher, log = console }) {
  return () => {
    detect();
    versionRefresher.refreshIfStale().catch((error) => log.error("novalauncher: version refresh failed", error));
  };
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
