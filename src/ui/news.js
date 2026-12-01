// The News & Changelog page (NOV-116): the GitHub releases of each app's repo
// in the novapizza organisation, read with the engine's github_releases
// command (src-tauri/src/main.rs) only when the page is shown, after it is
// painted, so nothing here runs at start or touches first paint.

// Releases shown per repo in the feed. The engine reads up to 10 per repo,
// which the "shipped in 30 days" count also uses.
export const RELEASES_SHOWN_PER_REPO = 3;

const DAY = 24 * 60 * 60 * 1000;

// The released apps with a repo: the ones whose releases are read.
export const releasedRepos = (products) => products.filter((p) => p.version.status !== "unreleased" && typeof p.repo === "string");

// The engine's answer is GitHub's data: only a tag, a valid date and text are kept.
function toRelease(item) {
  if (typeof item?.tag !== "string" || !item.tag) return null;
  const date = typeof item.publishedAt === "string" && !Number.isNaN(Date.parse(item.publishedAt)) ? item.publishedAt : null;
  return { tag: item.tag, publishedAt: date, body: typeof item.body === "string" ? item.body : null };
}

const NOT_READ = "The releases could not be read.";

function errorMessage(error) {
  const message = String(error?.message ?? error ?? "").trim();
  return message || NOT_READ;
}

// invoke: window.__TAURI__ core.invoke. onChange: the states changed, redraw.
// states(): per slug { state: "loading" | "ready" | "error", releases?, message? }.
export function createNewsFeed({ invoke, onChange }) {
  const states = {};

  function set(slug, state) {
    states[slug] = state;
    onChange();
  }

  async function read(p) {
    set(p.slug, { state: "loading" });
    let answer;
    try {
      answer = await invoke("github_releases", { repo: p.repo });
    } catch (error) {
      return set(p.slug, { state: "error", message: errorMessage(error) });
    }
    if (!Array.isArray(answer)) return set(p.slug, { state: "error", message: NOT_READ });
    set(p.slug, { state: "ready", releases: answer.map(toRelease).filter(Boolean) });
  }

  return {
    // Reads the releases of each released app with a repo: once, or again
    // after a failed read.
    load(products) {
      for (const p of releasedRepos(products)) {
        const state = states[p.slug];
        if (!state || state.state === "error") read(p);
      }
    },
    states: () => ({ ...states }),
  };
}

const time = (release) => (release.publishedAt ? Date.parse(release.publishedAt) : -Infinity);
// Newest first; two releases without a date keep their order.
const newestFirst = (a, b) => time(b) - time(a) || 0;
const readReleases = (states, slug) => (Object.hasOwn(states, slug) && states[slug].state === "ready" ? states[slug].releases : []);

// The feed: [{ product, release }] of every repo read, newest first, at most
// RELEASES_SHOWN_PER_REPO per repo; releases without a date last.
export function newsFeed(products, states) {
  return products
    .flatMap((product) =>
      [...readReleases(states, product.slug)]
        .sort(newestFirst)
        .slice(0, RELEASES_SHOWN_PER_REPO)
        .map((release) => ({ product, release })),
    )
    .sort((a, b) => newestFirst(a.release, b.release));
}

// How many releases read were published in the `days` before `now`.
export function shippedWithin(states, days, now) {
  const since = now.getTime() - days * DAY;
  return Object.keys(states)
    .flatMap((slug) => readReleases(states, slug))
    .filter((release) => time(release) >= since && time(release) <= now.getTime()).length;
}
