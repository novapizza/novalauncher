// Downloads & Updates page (NOV-095, Stitch nova_suite_launcher_downloads_updates).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as view from "./view.js";

const { renderView } = view;
const findUpdates = (...args) => view.findUpdates(...args);

const hue = { tile: "#1E1525", c300: "#F0ABFC", c500: "#D946EF", c700: "#A21CAF", g0: "#FAE8FF", g1: "#E879F9", g2: "#C026D3" };

function entry(overrides = {}) {
  return {
    slug: "novapad",
    name: "NovaPad",
    group: "dev",
    badge: null,
    blurb: "The editor.",
    short: "A fast editor.",
    platforms: ["mac", "windows"],
    launch: { status: "known", windows: { appId: "com.novapad.app", productName: "NovaPad" } },
    version: { status: "unchecked" },
    icon: { glyph: "braces", hue },
    ...overrides,
  };
}

const snapshot = {
  groups: [{ id: "dev", title: "Developer tools", description: "" }],
  products: [
    entry(),
    entry({ slug: "novagitx", name: "NovaGitX", blurb: "Git, graceful.", short: "A Git client." }),
    entry({ slug: "nmtr", name: "nmtr", blurb: "Live network.", short: "Traceroute." }),
    entry({ slug: "lumia", name: "Lumia", blurb: "Capture & share.", short: "Record your screen." }),
    entry({ slug: "cirrus", name: "Nova Cirrus", version: { status: "unreleased" } }),
  ],
};

// NovaPad and NovaGitX are out of date, nmtr is up to date, Lumia is not installed.
const VERSIONS = { novapad: "1.7.0", novagitx: "1.9.0", nmtr: "1.4.0", lumia: "3.0.0" };
const INSTALLED = {
  novapad: { version: "1.6.18", location: "C:\\Apps\\NovaPad" },
  novagitx: { version: "1.8.2", location: "" },
  nmtr: { version: "1.4.0", location: "" },
};

function page(overrides = {}) {
  return renderView("downloads", {
    snapshot,
    state: { filter: "all", query: "" },
    versions: VERSIONS,
    installed: INSTALLED,
    installs: {},
    platform: "windows",
    checking: false,
    checkedAt: null,
    themeChoice: "system",
    ...overrides,
  });
}

function section(html, name) {
  const start = html.indexOf(`data-section="${name}"`);
  assert.notEqual(start, -1, `section ${name} rendered`);
  return html.slice(start, html.indexOf("</section>", start));
}

const slugsIn = (html) => [...html.matchAll(/class="dl-[a-z]+" data-slug="([^"]+)"/g)].map((m) => m[1]);

test("findUpdates lists the installed, released apps whose catalog version is newer", () => {
  assert.deepEqual(findUpdates(snapshot.products, VERSIONS, INSTALLED), ["novapad", "novagitx"]);
});

test("findUpdates offers no update while either version is unknown", () => {
  assert.deepEqual(findUpdates(snapshot.products, {}, INSTALLED), []);
  assert.deepEqual(findUpdates(snapshot.products, VERSIONS, { novapad: { version: "", location: "" } }), []);
});

test("summary: counts the updates available", () => {
  assert.match(page(), /<h1>2 Updates Available<\/h1>/);
  assert.match(page({ installed: { novapad: INSTALLED.novapad } }), /<h1>1 Update Available<\/h1>/);
});

test("summary: says every installed app is up to date when no update is available", () => {
  assert.match(page({ installed: { nmtr: INSTALLED.nmtr } }), /<h1>All apps up to date<\/h1>/);
});

test("summary: says the check is still running before detection has finished, and still shows the cached state", () => {
  const html = page({ checking: true });

  assert.match(html, /Checking for updates…/);
  assert.match(html, /<h1>2 Updates Available<\/h1>/);
  assert.deepEqual(slugsIn(section(html, "pending")), ["novapad", "novagitx"]);
});

test("summary: shows when the last check finished", () => {
  const html = page({ checkedAt: new Date(2026, 11, 1, 9, 5) });

  assert.match(html, /Last checked <span class="mono">09:05<\/span>/);
  assert.doesNotMatch(html, /Checking for updates/);
});

test("summary: says the last check failed instead of when it finished", () => {
  const html = page({ checkedAt: new Date(2026, 11, 1, 9, 5), checkFailed: true });

  assert.match(html, /Last check failed <span class="mono">09:05<\/span>/);
  assert.doesNotMatch(html, /Last checked/);
});

test("summary: offers no Update All, and counts none ready, when every pending update has just finished", () => {
  const done = { state: "done", update: true };
  const html = page({ installs: { novapad: done, novagitx: done } });

  assert.doesNotMatch(html, /update-all/);
  assert.match(section(html, "pending"), />0 ready</);
  assert.match(page({ installs: { novapad: done } }), /data-action="update-all"/);
  assert.match(section(page({ installs: { novapad: done } }), "pending"), />1 ready</);
});

test("summary: counts the active downloads", () => {
  assert.doesNotMatch(page(), /active download/);
  assert.match(page({ installs: { lumia: { state: "downloading", percent: 5 } } }), /class="dl-chip">1 active download</);
  assert.match(
    page({ installs: { lumia: { state: "starting", percent: null }, novapad: { state: "verifying", percent: null, update: true } } }),
    /class="dl-chip">2 active downloads</,
  );
});

test("summary: offers Update All only while an update can be started", () => {
  assert.match(page(), /<button class="btn btn-primary" type="button" data-action="update-all">Update All<\/button>/);
  assert.doesNotMatch(page({ installed: { nmtr: INSTALLED.nmtr } }), /update-all/);
  const running = { state: "downloading", percent: 1, update: true };
  assert.doesNotMatch(page({ installs: { novapad: running, novagitx: running } }), /update-all/);
});

test("active downloads: shows each running install or update with the install engine's progress", () => {
  const html = section(
    page({ installs: { lumia: { state: "downloading", percent: 42 }, novapad: { state: "installing", percent: null, update: true } } }),
    "active",
  );

  assert.deepEqual(slugsIn(html), ["novapad", "lumia"]);
  assert.match(html, /<progress class="install-progress" max="100" value="42" aria-label="Installing Lumia"><\/progress>/);
  assert.match(html, /class="install-status"[^>]*>Downloading 42%</);
  assert.match(html, /aria-label="Updating NovaPad"/);
  assert.match(html, /class="install-status"[^>]*>Installing…</);
  assert.match(html, /NovaPad v1\.7\.0/);
  assert.doesNotMatch(html, /data-action=/);
});

test("active downloads: says nothing is downloading when no install runs", () => {
  const html = section(page({ installs: { lumia: { state: "error", message: "x" }, novapad: { state: "done", update: true } } }), "active");

  assert.deepEqual(slugsIn(html), []);
  assert.match(html, /Nothing is downloading/);
});

test("pending updates: shows each out-of-date app with its installed and new version and an Update button", () => {
  const html = section(page(), "pending");
  const novapad = html.slice(html.indexOf('data-slug="novapad"'), html.indexOf("</article>", html.indexOf('data-slug="novapad"')));

  assert.deepEqual(slugsIn(html), ["novapad", "novagitx"]);
  assert.match(html, /2 ready/);
  assert.match(novapad, /<h3>NovaPad<\/h3>/);
  assert.match(novapad, /v1\.6\.18<\/span>[^]*v1\.7\.0<\/span>/);
  assert.match(novapad, /<button class="btn btn-primary" type="button" data-action="update" data-slug="novapad">Update<\/button>/);
});

test("pending updates: an update in progress moves to active downloads", () => {
  const html = page({ installs: { novapad: { state: "downloading", percent: 10, update: true } } });

  assert.deepEqual(slugsIn(section(html, "pending")), ["novagitx"]);
  assert.deepEqual(slugsIn(section(html, "active")), ["novapad"]);
});

test("pending updates: a failed update shows its message as text and offers Retry", () => {
  const html = section(page({ installs: { novapad: { state: "error", message: "signature <b>bad</b>", update: true } } }), "pending");

  assert.match(html, /class="install-status error" role="alert"[^>]*>Update failed: signature &lt;b&gt;bad&lt;\/b&gt;</);
  assert.match(html, /<button class="btn btn-primary" type="button" data-action="update" data-slug="novapad">Retry<\/button>/);
  assert.doesNotMatch(html, /<b>/);
});

test("pending updates: a finished update says Updated until detection looks again", () => {
  const html = section(page({ installs: { novapad: { state: "done", update: true } } }), "pending");

  assert.match(html, /class="install-status success" role="status">Updated</);
  assert.doesNotMatch(html, /data-slug="novapad">Update</);
});

test("pending updates: says every installed app is up to date when none is pending", () => {
  const html = section(page({ installed: { nmtr: INSTALLED.nmtr } }), "pending");

  assert.deepEqual(slugsIn(html), []);
  assert.match(html, /Every installed app is up to date/);
});

test("installed and up to date: lists the installed apps with no update, with their version", () => {
  const html = section(page(), "current");

  assert.deepEqual(slugsIn(html), ["nmtr"]);
  assert.match(html, />1 app</);
  assert.match(html, /nmtr<\/strong>[^]*v1\.4\.0</);
  assert.doesNotMatch(html, /data-action=/);
});

test("no installed apps: says none was found and links to All Apps", () => {
  const html = page({ installed: {} });

  assert.match(html, /<h1>All apps up to date<\/h1>/);
  assert.match(section(html, "current"), /No installed Nova apps were found on this computer/);
  assert.match(section(html, "current"), /<button class="btn btn-secondary" type="button" data-nav="apps">Browse all apps<\/button>/);
});

// NOV-101: the design's parts the first version of the page left out.

const NOW = new Date("2026-12-01T12:00:00Z");
const minutesAgo = (n) => new Date(NOW.getTime() - n * 60_000);

test("summary: has the auto-update switch, wired like the Settings one, on when the setting is on", () => {
  const on = section(page({ autoUpdate: true }).replace("<section", '<section data-section="summary"'), "summary");
  const off = section(page({ autoUpdate: false }).replace("<section", '<section data-section="summary"'), "summary");

  assert.match(on, /<label class="switch dl-auto"><input type="checkbox" role="switch" name="auto-update" checked> Auto-update apps in background<\/label>/);
  assert.match(off, /<label class="switch dl-auto"><input type="checkbox" role="switch" name="auto-update"> Auto-update apps in background<\/label>/);
  assert.doesNotMatch(page({ autoUpdate: true }), /Auto-update is on/);
});

test("pending updates: an update that waits for the engine to start stays pending and says Queued", () => {
  const html = page({ installs: { novapad: { state: "starting", percent: null, update: true } } });
  const pending = section(html, "pending");

  assert.deepEqual(slugsIn(pending), ["novapad", "novagitx"]);
  assert.match(pending, /<button class="btn btn-ghost" type="button" disabled>Queued<\/button>/);
  assert.doesNotMatch(pending, /data-slug="novapad">Update</);
  assert.deepEqual(slugsIn(section(html, "active")), []);
  assert.doesNotMatch(html, /active download/);
  assert.match(pending, />1 ready</);
});

test("summary: Update All says Updating All… while updates run and none is left to start", () => {
  const queued = { state: "starting", percent: null, update: true };
  const running = { state: "downloading", percent: 1, update: true };
  const html = page({ installs: { novapad: queued, novagitx: running } });

  assert.match(html, /<button class="btn btn-ghost" type="button" disabled>Updating All…<\/button>/);
  assert.doesNotMatch(html, /data-action="update-all"/);
});

test("summary: Update All stays while an update can still be started, and says nothing once none runs", () => {
  const running = { state: "downloading", percent: 1, update: true };

  assert.match(page({ installs: { novapad: running } }), /data-action="update-all">Update All</);
  assert.doesNotMatch(page({ installs: { novapad: running } }), /Updating All/);
  assert.doesNotMatch(page({ installed: { nmtr: INSTALLED.nmtr } }), /Updating All/);
  assert.doesNotMatch(page({ installs: { lumia: { state: "downloading", percent: 1 } }, installed: { nmtr: INSTALLED.nmtr } }), /Updating All/);
});

test("installed and up to date: says when each app verified in the last check was checked", () => {
  const html = section(page({ checkedAt: minutesAgo(2), verified: ["nmtr"], now: NOW }), "current");

  assert.match(
    html,
    new RegExp(`<span class="dl-ago" data-ago="${minutesAgo(2).toISOString()}" data-ago-label="Checked">Checked 2m ago</span>`),
  );
  assert.match(html, />1 app verified</);
});

test("installed and up to date: says nothing about a check that did not verify the app or has not ended", () => {
  for (const options of [
    { checkedAt: minutesAgo(2), verified: [], now: NOW },
    { checkedAt: null, verified: ["nmtr"], now: NOW },
    { checking: true, checkedAt: minutesAgo(2), verified: ["nmtr"], now: NOW },
  ]) {
    const html = section(page(options), "current");
    assert.doesNotMatch(html, /Checked|verified/);
    assert.match(html, />1 app</);
  }
});

test("installed and up to date: an app whose installed version is unknown is not marked checked or verified", () => {
  const installed = { ...INSTALLED, nmtr: { version: "", location: "" } };
  const html = section(page({ installed, checkedAt: minutesAgo(2), verified: ["nmtr"], now: NOW }), "current");

  assert.match(html, /Version unknown/);
  assert.doesNotMatch(html, /Checked|verified/);
  assert.match(html, />1 app</);
});

test("pending updates: shows the download size and release date read from the manifest", () => {
  const html = section(
    page({ releases: { novapad: { size: 18_400_000, releaseDate: "2026-12-01T09:00:00.000Z" }, novagitx: { size: 228_000 } }, now: NOW }),
    "pending",
  );
  const novapad = html.slice(html.indexOf('data-slug="novapad"'), html.indexOf("</article>", html.indexOf('data-slug="novapad"')));
  const novagitx = html.slice(html.indexOf('data-slug="novagitx"'));

  assert.match(novapad, /<span class="dl-size">18\.4 MB<\/span>/);
  assert.match(
    novapad,
    /<span class="dl-ago" data-ago="2026-12-01T09:00:00.000Z" data-ago-label="Released">Released 3h ago<\/span>/,
  );
  assert.match(novagitx, /<span class="dl-size">228 KB<\/span>/);
  assert.doesNotMatch(novagitx, /Released/);
});

test("pending updates: shows no size or release date when the manifest has none", () => {
  const html = section(page({ now: NOW }), "pending");

  assert.doesNotMatch(html, /dl-size|Released/);
});

test("timeAgo words how long ago a time was, like the design", () => {
  const { timeAgo } = view;
  const ago = (ms) => timeAgo(new Date(NOW.getTime() - ms), NOW);

  assert.equal(ago(30_000), "just now");
  assert.equal(ago(-60_000), "just now");
  assert.equal(ago(2 * 60_000), "2m ago");
  assert.equal(ago(3 * 3_600_000), "3h ago");
  assert.equal(ago(30 * 3_600_000), "yesterday");
  assert.equal(ago(5 * 86_400_000), "5d ago");
});

test("renders novasuite text as text, never as HTML", () => {
  const html = renderView("downloads", {
    snapshot: { groups: snapshot.groups, products: [entry({ name: "<img src=x>", short: "<script>x</script>" })] },
    state: { filter: "all", query: "" },
    versions: { novapad: "1.7.0" },
    installed: { novapad: { version: "1.6.18", location: "" } },
    installs: {},
    themeChoice: "system",
  });

  assert.doesNotMatch(html, /<img src=x>|<script>/);
  assert.match(html, /&lt;img src=x&gt;/);
});

test("navigation: the sidebar opens the page and shows the number of updates on it", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const button = html.match(/<button class="nav-item" type="button" data-view="downloads">([\s\S]*?)<\/button>/);

  assert.ok(button, "Downloads & Updates nav button exists");
  assert.match(button[1], /Downloads &amp; Updates/);
  assert.match(button[1], /<span class="nav-badge" id="update-count" hidden><\/span>/);
});

const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");

function themeVars(theme) {
  const match = css.match(new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`));
  assert.ok(match, `theme ${theme} exists`);
  return [...match[1].matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]);
}

test("the page and the nav badge take their colours from both themes", () => {
  const rules = [...css.matchAll(/(^|\})\s*([^{}]*\.(?:dl-|nav-badge)[^{}]*)\{([^}]*)\}/gm)];
  for (const selector of [".dl-summary", ".dl-card", ".dl-row", ".dl-chip", ".dl-new", ".nav-badge", ".dl-auto", ".dl-size", ".dl-ago"]) {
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
