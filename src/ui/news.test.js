// The News & Changelog page (NOV-116, Stitch nova_suite_launcher_news_changelog):
// the GitHub releases of the novapizza repos (news.js) and the page (view.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import catalog from "./catalog.data.js";
import { RELEASES_SHOWN_PER_REPO, createNewsFeed, newsFeed, shippedWithin } from "./news.js";
import { renderView } from "./view.js";

const hue = { tile: "#1E1525", c300: "#F0ABFC", c500: "#D946EF", c700: "#A21CAF", g0: "#FAE8FF", g1: "#E879F9", g2: "#C026D3" };

function entry(overrides = {}) {
  return {
    slug: "novapad",
    repo: "novapad",
    name: "NovaPad",
    group: "dev",
    badge: null,
    blurb: "The editor.",
    short: "A fast editor.",
    platforms: ["mac", "windows"],
    launch: { status: "missing" },
    version: { status: "unchecked", manifests: {} },
    icon: { glyph: "braces", hue },
    ...overrides,
  };
}

const products = [
  entry(),
  entry({ slug: "lumia", repo: "lumia", name: "Lumia", group: "everyday", blurb: "Capture & share." }),
  entry({ slug: "novapdf", repo: "novapdf", name: "NovaQuire", blurb: "PDFs, handled." }),
  entry({ slug: "norepo", repo: null, name: "No Repo" }),
  entry({ slug: "cirrus", repo: "novacirrus", name: "Nova Cirrus", blurb: "Storage, your way.", short: "Self-hostable object storage.", version: { status: "unreleased" }, icon: { glyph: "cloud", hue } }),
];
const snapshot = { groups: [], products };
const NOW = new Date("2026-12-01T12:00:00Z");

const release = (tag, publishedAt, body = `Notes for ${tag}.`) => ({ tag, publishedAt, body });

// news.js: reading the releases.

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("news: load reads the releases of each released app's repo once", async () => {
  const calls = [];
  const feed = createNewsFeed({
    invoke: async (command, args) => {
      calls.push([command, args]);
      return [release("v1.0.0", "2026-11-29T12:00:00Z")];
    },
    onChange: () => {},
  });

  feed.load(products);
  assert.deepEqual(feed.states().novapad, { state: "loading" });
  feed.load(products);
  await tick();
  feed.load(products);

  assert.deepEqual(calls, [
    ["github_releases", { repo: "novapad" }],
    ["github_releases", { repo: "lumia" }],
    ["github_releases", { repo: "novapdf" }],
  ]);
  assert.deepEqual(feed.states().novapad, { state: "ready", releases: [release("v1.0.0", "2026-11-29T12:00:00Z")] });
  assert.equal(feed.states().cirrus, undefined, "an unreleased app has no releases to read");
  assert.equal(feed.states().norepo, undefined, "an app without a repo is not asked for");
});

test("news: load tries a failed read again", async () => {
  let calls = 0;
  const feed = createNewsFeed({
    invoke: async () => {
      calls += 1;
      throw new Error("HTTP status client error (403 Forbidden)");
    },
    onChange: () => {},
  });
  const one = [products[0]];

  feed.load(one);
  await tick();
  assert.deepEqual(feed.states().novapad, { state: "error", message: "HTTP status client error (403 Forbidden)" });
  feed.load(one);
  await tick();

  assert.equal(calls, 2);
});

test("news: an answer that is not a list of releases is a failed read", async () => {
  const feed = createNewsFeed({ invoke: async () => ({ tag: "v1" }), onChange: () => {} });

  feed.load([products[0]]);
  await tick();

  assert.deepEqual(feed.states().novapad, { state: "error", message: "The releases could not be read." });
});

test("news: keeps only releases with a tag, and only text and valid dates", async () => {
  const feed = createNewsFeed({
    invoke: async () => [
      { tag: "v1.0.0", publishedAt: "not a date", body: 42 },
      { tag: "", body: "empty tag" },
      { body: "no tag" },
      null,
      { tag: "v0.9.0", publishedAt: "2026-11-01T00:00:00Z", body: "Text.", extra: "<b>dropped</b>" },
    ],
    onChange: () => {},
  });

  feed.load([products[0]]);
  await tick();

  assert.deepEqual(feed.states().novapad.releases, [
    { tag: "v1.0.0", publishedAt: null, body: null },
    { tag: "v0.9.0", publishedAt: "2026-11-01T00:00:00Z", body: "Text." },
  ]);
});

test("news: the feed lists releases of every repo newest first, at most three per repo", () => {
  const states = {
    novapad: {
      state: "ready",
      releases: ["01", "05", "10", "20"].map((d) => release(`v1.${d}`, `2026-11-${d}T00:00:00Z`)).reverse(),
    },
    lumia: { state: "ready", releases: [release("v3.1.0", "2026-11-15T00:00:00Z"), release("v3.0.0", null)] },
    novapdf: { state: "error", message: "offline" },
  };

  assert.equal(RELEASES_SHOWN_PER_REPO, 3);
  assert.deepEqual(
    newsFeed(products, states).map(({ product, release: r }) => `${product.slug} ${r.tag}`),
    ["novapad v1.20", "lumia v3.1.0", "novapad v1.10", "novapad v1.05", "lumia v3.0.0"],
  );
});

test("news: counts the releases shipped in the last 30 days", () => {
  const states = {
    novapad: { state: "ready", releases: [release("v2", "2026-11-30T00:00:00Z"), release("v1", "2026-10-01T00:00:00Z")] },
    lumia: { state: "ready", releases: [release("v3", "2026-11-02T00:00:00Z"), release("v0", null)] },
    novapdf: { state: "loading" },
  };

  assert.equal(shippedWithin(states, 30, NOW), 2);
});

// view.js: the page.

function news(options = {}) {
  return renderView("news", {
    snapshot,
    state: { filter: "all", query: "", newsFilter: "all" },
    versions: {},
    installed: {},
    news: {},
    themeChoice: "system",
    now: NOW,
    ...options,
  });
}

// One release card, from its opening tag to its end.
function card(html, slug, tag) {
  const start = html.indexOf(`<article class="news-release" data-slug="${slug}" data-tag="${tag}"`);
  assert.notEqual(start, -1, `release card ${slug} ${tag} rendered`);
  return html.slice(start, html.indexOf("</article>", start));
}

function repoCard(html, slug) {
  const start = html.indexOf(`<article class="news-repo" data-slug="${slug}"`);
  assert.notEqual(start, -1, `repo card ${slug} rendered`);
  return html.slice(start, html.indexOf("</article>", start));
}

test("news page: the header counts the apps and offers the All, Releases and Roadmap tabs", () => {
  const html = news({ state: { filter: "all", query: "", newsFilter: "releases" } });

  assert.match(html, /03 \/ Dispatch/);
  assert.match(html, /<h1>News &amp; Changelog<\/h1>/);
  assert.match(html, /Release notes and roadmap milestones across all 5 Nova Suite apps\./);
  assert.deepEqual(
    [...html.matchAll(/<button class="filter-pill" type="button" data-news-filter="(\w+)" aria-pressed="(true|false)">([^<]+)<\/button>/g)].map((m) => m.slice(1)),
    [
      ["all", "false", "All News"],
      ["releases", "true", "Releases"],
      ["roadmap", "false", "Roadmap"],
    ],
  );
  assert.doesNotMatch(html, / data-filter=/, "the tabs do not drive the All Apps filter");
});

test("news page: a release card shows the app, its tag, when it was released and its notes", () => {
  const html = news({ news: { novapad: { state: "ready", releases: [release("v2.4.0", "2026-11-25T12:00:00Z", "## Fixes\n- Faster open.")] } } });
  const pad = card(html, "novapad", "v2.4.0");

  assert.match(pad, /<h3>NovaPad<\/h3>/);
  assert.match(pad, /<span class="news-tag mono">v2\.4\.0<\/span>/);
  assert.match(pad, /<span class="chip">Releases<\/span>/);
  assert.match(pad, /The editor\. · <span class="dl-ago" data-ago="2026-11-25T12:00:00\.000Z" data-ago-label="Released">Released 6d ago<\/span>/);
  assert.match(pad, /<div class="dl-changelog-body"><h4>Fixes<\/h4><ul><li>Faster open\.<\/li><\/ul><\/div>/);
});

test("news page: a release without notes or date says so", () => {
  const pad = card(news({ news: { novapad: { state: "ready", releases: [release("v2.4.0", null, null)] } } }), "novapad", "v2.4.0");

  assert.match(pad, /This release has no release notes\./);
  assert.doesNotMatch(pad, /data-ago/);
});

test("news page: a hostile release text cannot inject markup", () => {
  const hostile = '<img src=x onerror="alert(1)">\n<script>x</script>\n[click](javascript:alert(1))';
  const pad = card(news({ news: { novapad: { state: "ready", releases: [release("v2.4.0<script>", null, hostile)] } } }), "novapad", "v2.4.0&lt;script&gt;");

  assert.doesNotMatch(pad, /<(script|img|a)\b/i);
  assert.doesNotMatch(pad, /javascript:/);
  assert.match(pad, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

// First paint: the page is drawn before any release is read.
test("news page: each repo says its releases are loading until they are read", () => {
  const html = news();

  for (const slug of ["novapad", "lumia", "novapdf"]) assert.match(repoCard(html, slug), /Loading releases…/);
  assert.doesNotMatch(html, /news-repo" data-slug="(cirrus|norepo)"/);
});

test("news page: a failed read says why and falls back to the repo's release link", () => {
  const lumia = repoCard(news({ news: { lumia: { state: "error", message: "HTTP status client error (403 Forbidden)" } } }), "lumia");

  assert.match(lumia, /<h3>Lumia<\/h3>/);
  assert.match(lumia, /role="alert">Could not read the releases: HTTP status client error \(403 Forbidden\)</);
  assert.match(lumia, /<span class="news-link mono">https:\/\/github\.com\/novapizza\/lumia\/releases<\/span>/);
});

test("news page: a repo without releases says so and shows its release link", () => {
  const lumia = repoCard(news({ news: { lumia: { state: "ready", releases: [] } } }), "lumia");

  assert.match(lumia, /No releases on GitHub yet\./);
  assert.match(lumia, /https:\/\/github\.com\/novapizza\/lumia\/releases/);
});

test("news page: the roadmap card shows the coming-soon app, and Notify Me opens its page", () => {
  const html = news();
  const start = html.indexOf('<section class="news-feature" data-slug="cirrus"');
  assert.notEqual(start, -1, "roadmap card rendered");
  const feature = html.slice(start, html.indexOf("</section>", start));

  assert.match(feature, /<span class="home-soon">Coming Soon<\/span>/);
  assert.match(feature, /<span class="chip">Roadmap<\/span>/);
  assert.match(feature, /<h2>Nova Cirrus<\/h2>/);
  assert.match(feature, /Storage, your way\./);
  assert.match(feature, /Self-hostable object storage\./);
  assert.match(feature, /<button class="btn btn-primary" type="button" data-action="open-page" data-slug="cirrus"[^>]*><svg class="icon" data-icon="bell"[^>]*>.*?<\/svg>Notify Me<\/button>/);
});

test("news page: the Releases tab hides the roadmap and the Roadmap tab hides the releases", () => {
  const states = { novapad: { state: "ready", releases: [release("v2.4.0", null)] } };
  const releases = news({ news: states, state: { filter: "all", query: "", newsFilter: "releases" } });
  const roadmap = news({ news: states, state: { filter: "all", query: "", newsFilter: "roadmap" } });

  assert.match(releases, /news-release/);
  assert.doesNotMatch(releases, /news-feature/);
  assert.match(roadmap, /news-feature/);
  assert.doesNotMatch(roadmap, /news-release|news-repo/);
});

test("news page: the sidebar counts builds shipped in 30 days, apps and ready apps", () => {
  const html = news({
    news: {
      novapad: { state: "ready", releases: [release("v2", "2026-11-30T00:00:00Z"), release("v1", "2026-10-01T00:00:00Z")] },
      lumia: { state: "ready", releases: [release("v3", "2026-11-02T00:00:00Z")] },
    },
  });

  assert.match(html, /<strong class="news-big">2<\/strong> <span class="muted">shipped builds in 30 days<\/span>/);
  assert.match(html, /<strong>5<\/strong><span>Apps<\/span>/);
  assert.match(html, /<strong class="accent">4<\/strong><span>Ready<\/span>/);
});

test("news page: renders from the bundled catalog", () => {
  const html = news({ snapshot: catalog });

  assert.match(html, /across all 10 Nova Suite apps/);
  assert.match(html, /news-feature" data-slug="cirrus"/);
});

// Dark and light: every News rule takes its colours from theme variables that
// both themes set.
const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");

function themeVars(theme) {
  const match = css.match(new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`));
  assert.ok(match, `theme ${theme} exists`);
  return [...match[1].matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]);
}

test("news page: its parts take their colours from both themes", () => {
  const rules = [...css.matchAll(/(^|\})\s*([^{}]*\.news-[^{}]*)\{([^}]*)\}/gm)];
  for (const selector of [".news-head", ".news-feature", ".news-release", ".news-repo", ".news-tag", ".news-link", ".news-side"]) {
    assert.ok(rules.some((m) => m[2].includes(selector)), `rule for ${selector}`);
  }
  for (const [, , selector, body] of rules) {
    assert.doesNotMatch(body, /#[0-9a-f]{3,8}\b|rgba?\(/i, `${selector.trim()} uses theme variables, not raw colours`);
    for (const [, name] of body.matchAll(/var\((--[\w-]+)\)/g)) {
      if (name.startsWith("--radius") || name.startsWith("--font")) continue;
      for (const theme of ["dark", "light"]) assert.ok(themeVars(theme).includes(name), `${theme} theme sets ${name}`);
    }
  }
});
