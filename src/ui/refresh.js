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
