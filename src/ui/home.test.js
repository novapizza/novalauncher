// The Home page (NOV-113, Stitch nova_suite_launcher_home): What's New, the
// latest release notes of the What's New products, and the Nova Cirrus card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import catalog from "./catalog.data.js";
import { createChangelogs } from "./changelog.js";
import { WHATS_NEW, latestReleaseSlugs, renderView } from "./view.js";

const LINK = "https://github.com/novapizza/novaproxy/releases/tag/v2.4.0";

function home(options = {}) {
  return renderView("home", {
    snapshot: catalog,
    state: { filter: "all", query: "" },
    versions: {},
    installed: {},
    changelogs: {},
    releases: {},
    themeChoice: "system",
    now: new Date("2026-12-01T12:00:00Z"),
    ...options,
  });
}

// The markup of one block, from its data-slug to the end of that block.
function block(html, cls, slug) {
  const start = html.indexOf(`<${cls === "home-note" ? "article" : "div"} class="${cls}" data-slug="${slug}"`);
  assert.notEqual(start, -1, `${cls} ${slug} rendered`);
  return html.slice(start, html.indexOf(cls === "home-note" ? "</article>" : "</p></div>", start));
}

const whatsNew = (html) => {
  const start = html.indexOf('<aside class="home-news"');
  assert.notEqual(start, -1, "What's New rendered");
  return html.slice(start, html.indexOf("</aside>", start));
};

const note = (html, slug) => block(html, "home-note", slug);

test("home: What's New lists NovaFinder and NovaProxy, the two products the design names", () => {
  const card = whatsNew(home());

  assert.deepEqual(WHATS_NEW, ["novafinder", "novaproxy"]);
  assert.match(card, /<h2[^>]*>What&#39;s New<\/h2>/);
  assert.match(card, /2 Releases/);
  assert.deepEqual(
    [...card.matchAll(/class="home-release" data-slug="([^"]+)"/g)].map((m) => m[1]),
    ["novafinder", "novaproxy"],
  );
  assert.match(card, /NovaFinder[\s\S]*Spotlight, rethought\. A file manager for the parts Finder gets wrong\./);
  assert.match(card, /NovaProxy[\s\S]*See the wire\. Inspect HTTP and HTTPS traffic as it happens\./);
});

test("home: What's New shows each product's latest version and its badge", () => {
  const html = home({ versions: { novafinder: "0.9.0", novaproxy: "2.4.0" } });

  assert.match(block(html, "home-release", "novafinder"), /<span class="chip chip-badge">Beta<\/span>/);
  assert.match(block(html, "home-release", "novafinder"), /<span class="home-version mono">v0\.9\.0<\/span>/);
  assert.match(block(html, "home-release", "novaproxy"), /<span class="home-version mono">v2\.4\.0<\/span>/);
  assert.doesNotMatch(block(html, "home-release", "novaproxy"), /chip-badge/);
});

test("home: What's New shows no version before the latest version is known", () => {
  assert.doesNotMatch(whatsNew(home()), /home-version/);
});

test("home: release notes show the changelog text of the GitHub release", () => {
  const html = home({
    changelogs: { novaproxy: { open: false, state: "ready", version: "2.4.0", notes: LINK, changelog: "## Fixes\n- Faster open." } },
  });
  const proxy = note(html, "novaproxy");

  assert.match(html, /02 \/ Changelog &amp; Roadmap/);
  assert.match(html, /Latest Release Notes/);
  assert.match(proxy, /<strong>NovaProxy v2\.4\.0<\/strong>/);
  assert.match(proxy, /<div class="dl-changelog-body"><h4>Fixes<\/h4><ul><li>Faster open\.<\/li><\/ul><\/div>/);
  assert.doesNotMatch(proxy, /releases\/tag/);
});

test("home: release notes fall back to the release link when the release has no text", () => {
  const proxy = note(home({ changelogs: { novaproxy: { open: false, state: "ready", version: "2.4.0", notes: LINK } } }), "novaproxy");

  assert.match(proxy, /<li>https:\/\/github\.com\/novapizza\/novaproxy\/releases\/tag\/v2\.4\.0<\/li>/);
  assert.doesNotMatch(proxy, /dl-changelog-body|role="alert"/);
});

// First paint: Home is drawn before any release data is read.
test("home: release notes say they are loading until they are read", () => {
  const html = home();

  for (const slug of WHATS_NEW) assert.match(note(html, slug), /Loading release notes…/);
});

test("home: a failed release notes read says why and offers the product page", () => {
  const finder = note(home({ changelogs: { novafinder: { open: false, state: "error", message: "novafinder has no windows release" } } }), "novafinder");

  assert.match(finder, /role="alert">Could not read the release notes: novafinder has no windows release</);
  assert.match(finder, /<button class="btn btn-secondary" type="button" data-action="open-page" data-slug="novafinder"><svg class="icon" data-icon="external"[^>]*>.*?<\/svg>Open NovaFinder page<\/button>/);
});

test("home: a hostile release text cannot inject markup", () => {
  const proxy = note(
    home({ changelogs: { novaproxy: { open: false, state: "ready", notes: LINK, changelog: '<img src=x onerror="alert(1)">\n<script>x</script>' } } }),
    "novaproxy",
  );

  assert.doesNotMatch(proxy, /<(script|img)\b/i);
  assert.match(proxy, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test("home: release notes show the latest version and when it was released", () => {
  const proxy = note(
    home({ versions: { novaproxy: "2.4.0" }, releases: { novaproxy: { releaseDate: "2026-11-29T12:00:00Z" } } }),
    "novaproxy",
  );

  assert.match(proxy, /<strong>NovaProxy v2\.4\.0<\/strong>/);
  assert.match(proxy, /data-ago="2026-11-29T12:00:00\.000Z" data-ago-label="Released">Released 2d ago</);
});

const cirrus = (html) => {
  const start = html.indexOf('<aside class="home-cirrus"');
  assert.notEqual(start, -1, "Nova Cirrus card rendered");
  return html.slice(start, html.indexOf("</aside>", start));
};

test("home: the Nova Cirrus card shows the coming-soon product from the catalog", () => {
  const card = cirrus(home());

  assert.match(card, /<strong>Nova Cirrus<\/strong>/);
  assert.match(card, /<span class="home-soon">Coming Soon<\/span>/);
  assert.match(card, /<h3>Storage, your way\.<\/h3>/);
  assert.match(card, /Self-hostable object storage with a web dashboard\./);
  assert.match(card, /<span class="home-status">In development<\/span>/);
});

// The launcher has no way to send a subscription: Notify Me opens the
// product's novasuite page instead of promising a notification.
test("home: Notify Me opens the Nova Cirrus page", () => {
  assert.match(cirrus(home()), /<button class="btn btn-secondary" type="button" data-action="open-page" data-slug="cirrus"[^>]*><svg class="icon" data-icon="bell"[^>]*>.*?<\/svg>Notify Me<\/button>/);
});

test("home: the Nova Cirrus card is left out when the catalog has no Nova Cirrus", () => {
  const html = home({ snapshot: { ...catalog, products: catalog.products.filter((p) => p.slug !== "cirrus") } });

  assert.doesNotMatch(html, /home-cirrus/);
});

// Quick Launch (NOV-126): the installed apps this OS can launch, from the
// installed-app lookup, each with the same Launch action as the All Apps card.

const quickLaunch = (html) => {
  const start = html.indexOf('<section class="app-section" data-section="quick-launch"');
  assert.notEqual(start, -1, "Quick Launch rendered");
  return html.slice(start, html.indexOf("</section>", start));
};

const launchSlugs = (html) => [...quickLaunch(html).matchAll(/class="home-launch" data-slug="([^"]+)"/g)].map((m) => m[1]);

test("home: Quick Launch shows each installed app as a launch card", () => {
  const html = home({
    platform: "windows",
    checking: false,
    installed: { novaproxy: { version: "2.4.0", location: "C:\\Apps\\NovaProxy" }, novapad: { version: "1.9.2", location: "" } },
  });
  const row = quickLaunch(html);

  assert.match(row, /01 \/ Installed/);
  assert.match(row, /<h2>Quick Launch<\/h2>/);
  assert.deepEqual(launchSlugs(html), ["novapad", "novaproxy"]);
  const pad = row.slice(row.indexOf('data-slug="novapad"'), row.indexOf("</article>", row.indexOf('data-slug="novapad"')));
  assert.match(pad, /<svg class="app-icon" data-glyph="braces"/);
  assert.match(pad, /<span class="home-version mono">v1\.9\.2<\/span>/);
  assert.match(pad, /<h3>NovaPad<\/h3>/);
  assert.match(pad, /The editor\. A fast, modern text and code editor with live previews\./);
  assert.match(pad, /<button class="btn btn-secondary" type="button" data-action="launch" data-slug="novapad"><svg class="icon" data-icon="play"[^>]*>.*?<\/svg>Launch<\/button>/);
  assert.doesNotMatch(row, /can&#39;t be detected|can't be detected|no launch data/);
});

test("home: Quick Launch leaves out installed apps this OS has no launch id for", () => {
  // novaclipboard has only a macOS bundle id in novasuite.
  const html = home({ platform: "windows", checking: false, installed: { novaclipboard: { version: "1.2.0", location: "" }, nmtr: { version: "1.8.0", location: "" } } });

  assert.deepEqual(launchSlugs(html), ["nmtr"]);
});

test("home: Quick Launch says so when no installed app was found", () => {
  const row = quickLaunch(home({ platform: "windows", checking: false, installed: {} }));

  assert.match(row, /<div class="empty-state">No installed Nova apps were found on this computer\. /);
  assert.match(row, /<button class="btn btn-secondary" type="button" data-nav="apps"><svg class="icon" data-icon="grid"[^>]*>.*?<\/svg>Browse all apps<\/button>/);
  assert.doesNotMatch(row, /home-launch/);
});

// First paint: the cached lookup is drawn at once; the row fills when detection ends.
test("home: Quick Launch says it is looking while the first detection runs", () => {
  assert.match(quickLaunch(home({ platform: "windows", checking: true, installed: {} })), /Looking for installed apps…/);
  assert.deepEqual(launchSlugs(home({ platform: "windows", checking: true, installed: { nmtr: { version: "1.8.0", location: "" } } })), ["nmtr"]);
});

// Hero (design code.html:32, :46).
test("home: the hero offers Star on GitHub", () => {
  assert.match(home(), /<div class="hero-actions">[\s\S]*<button class="btn btn-secondary" type="button" data-action="open-github"><svg class="icon" data-icon="star"[^>]*>.*?<\/svg>Star on GitHub<\/button>/);
});

test("NOV-135: the hero's Explore the apps shows the All Apps grid icon", () => {
  assert.match(home(), /<div class="hero-actions"><button class="btn btn-primary" type="button" data-nav="apps"><svg class="icon" data-icon="grid"[^>]*>.*?<\/svg>Explore the apps<\/button>/);
});

test("home: the hero shows the 100% open source figure", () => {
  assert.match(home(), /<strong class="home-open">100%<\/strong>\s*<span>open source<\/span>/);
});

// What's New and Latest Release Notes per platform (NOV-126).

const releaseSlugs = (html) => [...whatsNew(html).matchAll(/class="home-release" data-slug="([^"]+)"/g)].map((m) => m[1]);
const noteSlugs = (html) => [...html.matchAll(/class="home-note" data-slug="([^"]+)"/g)].map((m) => m[1]);

test("home: Latest Release Notes shows NovaProxy, NovaFinder and nmtr as in the design", () => {
  const html = home({ platform: "mac" });

  assert.deepEqual(noteSlugs(html), ["novaproxy", "novafinder", "nmtr"]);
  assert.deepEqual(latestReleaseSlugs(catalog.products, { platform: "mac", releases: {} }), ["novaproxy", "novafinder", "nmtr"]);
});

test("home: on macOS What's New keeps the design's pair, which both have a macOS release", () => {
  const html = home({ platform: "mac", releases: { novapad: { releaseDate: "2026-11-30T00:00:00Z" }, lumia: { releaseDate: "2026-11-29T00:00:00Z" } } });

  assert.deepEqual(releaseSlugs(html), ["novafinder", "novaproxy"]);
});

test("home: on Windows What's New shows the two products with the newest Windows release", () => {
  const releases = {
    novaproxy: { releaseDate: "2026-10-01T00:00:00Z" },
    novapdf: { releaseDate: "2026-11-28T00:00:00Z" },
    nmtr: { releaseDate: "2026-11-30T00:00:00Z" },
    lumia: { releaseDate: "2026-11-20T00:00:00Z" },
  };
  const html = home({ platform: "windows", releases });

  assert.deepEqual(releaseSlugs(html), ["nmtr", "novapdf"]);
  assert.match(whatsNew(html), /2 Releases/);
  assert.deepEqual(noteSlugs(html), ["nmtr", "novapdf", "lumia"]);
  assert.deepEqual(latestReleaseSlugs(catalog.products, { platform: "windows", releases }), ["nmtr", "novapdf", "lumia"]);
});

// Before the manifests are read there is no release date: the design's
// products that have a Windows release come first, then catalog order.
test("home: on Windows, before release dates are read, the design's products with a Windows release come first", () => {
  const html = home({ platform: "windows" });

  assert.deepEqual(releaseSlugs(html), ["novaproxy", "nmtr"]);
  assert.deepEqual(noteSlugs(html), ["novaproxy", "nmtr", "novapad"]);
});

test("home: What's New never shows a product without a release on this platform", () => {
  const html = home({
    platform: "windows",
    changelogs: { novafinder: { open: false, state: "error", message: "novafinder has no windows release" } },
  });

  assert.doesNotMatch(html, /data-slug="novafinder"/);
  assert.doesNotMatch(html, /has no windows release/);
});

// changelog.js: Home reads the release notes without opening View Changelog.

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("changelog: load reads the release notes once, without opening the changelog", async () => {
  const calls = [];
  const changelogs = createChangelogs({
    invoke: async (command, args) => {
      calls.push([command, args]);
      return { version: "2.4.0", notes: LINK, changelog: "Text." };
    },
    onChange: () => {},
  });

  changelogs.load("novaproxy");
  assert.deepEqual(changelogs.states().novaproxy, { open: false, state: "loading" });
  changelogs.load("novaproxy");
  await tick();
  changelogs.load("novaproxy");

  assert.deepEqual(calls, [["release_notes", { productId: "novaproxy" }]]);
  assert.deepEqual(changelogs.states().novaproxy, { open: false, state: "ready", version: "2.4.0", notes: LINK, changelog: "Text." });
});

test("changelog: load tries a failed read again", async () => {
  let calls = 0;
  const changelogs = createChangelogs({
    invoke: async () => {
      calls += 1;
      throw new Error("offline");
    },
    onChange: () => {},
  });

  changelogs.load("novaproxy");
  await tick();
  assert.deepEqual(changelogs.states().novaproxy, { open: false, state: "error", message: "offline" });
  changelogs.load("novaproxy");
  await tick();

  assert.equal(calls, 2);
});

test("changelog: notes loaded for Home open on View Changelog without a second read", async () => {
  let calls = 0;
  const changelogs = createChangelogs({
    invoke: async () => {
      calls += 1;
      return { version: "2.4.0", notes: LINK };
    },
    onChange: () => {},
  });

  changelogs.load("novaproxy");
  await tick();
  changelogs.toggle("novaproxy");

  assert.equal(calls, 1);
  assert.equal(changelogs.states().novaproxy.open, true);
});

// Dark and light: every Home rule takes its colours from theme variables that
// both themes set.
const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");

function themeVars(theme) {
  const match = css.match(new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`));
  assert.ok(match, `theme ${theme} exists`);
  return [...match[1].matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]);
}

test("home: the new parts take their colours from both themes", () => {
  const rules = [...css.matchAll(/(^|\})\s*([^{}]*\.home-[^{}]*)\{([^}]*)\}/gm)];
  for (const selector of [
    ".home-news",
    ".home-release",
    ".home-version",
    ".home-note",
    ".home-cirrus",
    ".home-soon",
    ".home-status",
    ".home-launch",
    ".home-open",
  ]) {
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
