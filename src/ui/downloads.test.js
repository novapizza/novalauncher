// Downloads & Updates page (NOV-095, Stitch nova_suite_launcher_downloads_updates).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import * as view from "./view.js";
import { createChangelogs } from "./changelog.js";
import { createInstaller } from "./install.js";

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
  assert.match(page(), /<h1>2 updates available<\/h1>/);
  assert.match(page({ installed: { novapad: INSTALLED.novapad } }), /<h1>1 update available<\/h1>/);
});

test("summary: says every installed app is up to date when no update is available", () => {
  assert.match(page({ installed: { nmtr: INSTALLED.nmtr } }), /<h1>All apps up to date<\/h1>/);
});

test("summary: says the check is still running before detection has finished, and still shows the cached state", () => {
  const html = page({ checking: true });

  assert.match(html, /Checking for updates…/);
  assert.match(html, /<h1>2 updates available<\/h1>/);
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
  assert.match(page(), /<button class="btn btn-primary" type="button" data-action="update-all"><svg class="icon" data-icon="download-circle"[^>]*>.*?<\/svg>Update all<\/button>/);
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
  assert.doesNotMatch(html, /data-action="(install|update)"/);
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
  assert.match(novapad, /<button class="btn btn-update" type="button" data-action="update" data-slug="novapad"><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Update<\/button>/);
});

test("pending updates: an update in progress moves to active downloads", () => {
  const html = page({ installs: { novapad: { state: "downloading", percent: 10, update: true } } });

  assert.deepEqual(slugsIn(section(html, "pending")), ["novagitx"]);
  assert.deepEqual(slugsIn(section(html, "active")), ["novapad"]);
});

test("pending updates: a failed update shows its message as text and offers Retry", () => {
  const html = section(page({ installs: { novapad: { state: "error", message: "signature <b>bad</b>", update: true } } }), "pending");

  assert.match(html, /class="install-status error" role="alert"[^>]*>Update failed: signature &lt;b&gt;bad&lt;\/b&gt;</);
  assert.match(html, /<button class="btn btn-update" type="button" data-action="update" data-slug="novapad"><svg class="icon" data-icon="rotate"[^>]*>.*?<\/svg>Retry<\/button>/);
  assert.doesNotMatch(html, /<b>/);
});

test("pending updates: a finished update says Updated until detection looks again", () => {
  const html = section(page({ installs: { novapad: { state: "done", update: true } } }), "pending");

  assert.match(html, /class="install-status success" role="status">Updated</);
  assert.doesNotMatch(html, /data-action="update" data-slug="novapad"/);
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
  assert.match(section(html, "current"), /<button class="btn btn-secondary" type="button" data-nav="apps"><svg class="icon" data-icon="grid"[^>]*>.*?<\/svg>Browse all apps<\/button>/);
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

// NOV-123: a queued update is also listed under Active Downloads, so the page
// never says "Nothing is downloading." while an update waits for the engine.
test("pending updates: an update that waits for the engine to start stays pending, says Queued, and is listed as active", () => {
  const html = page({ installs: { novapad: { state: "starting", percent: null, update: true } } });
  const pending = section(html, "pending");

  assert.deepEqual(slugsIn(pending), ["novapad", "novagitx"]);
  assert.match(pending, /<button class="btn btn-update" type="button" disabled>Queued<\/button>/);
  assert.doesNotMatch(pending, /data-action="update" data-slug="novapad"/);
  assert.deepEqual(slugsIn(section(html, "active")), ["novapad"]);
  assert.match(html, /class="dl-chip">1 active download</);
  assert.match(pending, />1 ready</);
});

test("active downloads: a queued update shows as starting, with an unknown progress and no Pause or Cancel", () => {
  const row = activeRow(section(page({ installs: { novapad: { state: "starting", percent: null, update: true } } }), "active"), "novapad");

  assert.match(row, /<progress class="install-progress" max="100" aria-label="Updating NovaPad"><\/progress>/);
  assert.match(row, /class="install-status"[^>]*>Starting…</);
  assert.match(row, /<button class="btn btn-update" type="button" disabled aria-busy="true"><span class="spinner" aria-hidden="true"><\/span>Updating…<\/button>/);
  assert.doesNotMatch(row, /data-action=/);
});

test("active downloads: says nothing is downloading only while nothing is queued or running", () => {
  const empty = /Nothing is downloading\./;
  const queued = { state: "starting", percent: null, update: true };

  assert.match(section(page(), "active"), empty);
  assert.doesNotMatch(section(page({ installs: { novapad: queued } }), "active"), empty);
  assert.doesNotMatch(section(page({ installs: { novapad: { ...queued, state: "downloading", percent: 3 } } }), "active"), empty);
  assert.match(section(page({ installs: { novapad: { state: "error", message: "x", update: true } } }), "active"), empty);
});

test("update flow: the card and Active Downloads follow an update from Queued through progress to done or failed", async () => {
  let emit;
  const runs = [];
  const installer = createInstaller({
    invoke: () => {
      const run = {};
      run.promise = new Promise((resolve, reject) => Object.assign(run, { resolve, reject }));
      runs.push(run);
      return run.promise;
    },
    listen: async (_event, handler) => {
      emit = (payload) => handler({ payload });
    },
    onChange: () => {},
    onInstalled: () => new Promise(() => {}), // Detection has not looked again yet.
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const now = () => page({ installs: installer.states() });

  installer.install("novapad", { update: true });
  await settle();
  let html = now();
  assert.match(pendingCard(html, "novapad"), /disabled>Queued<\/button>/);
  assert.deepEqual(slugsIn(section(html, "active")), ["novapad"]);
  assert.doesNotMatch(section(html, "active"), /Nothing is downloading/);

  emit({ productId: "novapad", state: "downloading", percent: 40 });
  html = now();
  assert.deepEqual(slugsIn(section(html, "active")), ["novapad"]);
  assert.match(activeRow(section(html, "active"), "novapad"), /Downloading 40%/);
  assert.deepEqual(slugsIn(section(html, "pending")), ["novagitx"]);

  runs[0].resolve();
  await settle();
  html = now();
  assert.match(pendingCard(html, "novapad"), /class="install-status success" role="status">Updated</);
  assert.match(section(html, "active"), /Nothing is downloading\./);

  installer.install("novagitx", { update: true });
  await settle();
  assert.deepEqual(slugsIn(section(now(), "active")), ["novagitx"]);
  runs[1].reject("signature bad");
  await settle();
  html = now();
  assert.match(pendingCard(html, "novagitx"), /Update failed: signature bad</);
  assert.match(pendingCard(html, "novagitx"), /data-action="update" data-slug="novagitx"><svg class="icon" data-icon="rotate"[^>]*>.*?<\/svg>Retry</);
  assert.match(section(html, "active"), /Nothing is downloading\./);
});

test("summary: Update All says Updating All… while updates run and none is left to start", () => {
  const queued = { state: "starting", percent: null, update: true };
  const running = { state: "downloading", percent: 1, update: true };
  const html = page({ installs: { novapad: queued, novagitx: running } });

  assert.match(html, /<button class="btn btn-primary" type="button" disabled aria-busy="true"><span class="spinner" aria-hidden="true"><\/span>Updating all…<\/button>/);
  assert.doesNotMatch(html, /data-action="update-all"/);
});

test("summary: Update All stays while an update can still be started, and says nothing once none runs", () => {
  const running = { state: "downloading", percent: 1, update: true };

  assert.match(page({ installs: { novapad: running } }), /data-action="update-all"><svg class="icon" data-icon="download-circle"[^>]*>.*?<\/svg>Update all</);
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

// NOV-104: Pause and Cancel, bytes and time left, bandwidth, the platform
// label and speed graph, and View Changelog (engine contract from NOV-103).

const DOWNLOADING = {
  state: "downloading",
  percent: 68,
  downloadedBytes: 14_200_000,
  totalBytes: 21_000_000,
  bytesPerSecond: 3_400_000,
  speeds: [1_000_000, 2_000_000, 3_400_000],
};

const activeRow = (html, slug) => {
  const start = html.indexOf(`class="dl-active" data-slug="${slug}"`);
  assert.notEqual(start, -1, `active row ${slug} rendered`);
  const next = html.indexOf('class="dl-active"', start + 1);
  return html.slice(start, next === -1 ? undefined : next);
};

test("active downloads: shows the percent with MB done and total, and the time left", () => {
  const row = activeRow(section(page({ installs: { lumia: DOWNLOADING } }), "active"), "lumia");

  assert.match(row, /class="install-status"[^>]*>Downloading 68% · 14\.2 MB \/ 21\.0 MB</);
  assert.match(row, /<span class="dl-eta">~2s remaining<\/span>/);
});

test("active downloads: a download with nothing done yet shows 0 KB, not 1 KB", () => {
  const row = (downloadedBytes) =>
    activeRow(section(page({ installs: { lumia: { ...DOWNLOADING, percent: 0, downloadedBytes } } }), "active"), "lumia");

  assert.match(row(0), /class="install-status"[^>]*>Downloading 0% · 0 KB \/ 21\.0 MB</);
  assert.match(row(400), /class="install-status"[^>]*>Downloading 0% · 0 KB \/ 21\.0 MB</);
});

test("active downloads: a stalled download shows a bandwidth of 0 B/s and no time left", () => {
  const html = section(page({ installs: { lumia: { ...DOWNLOADING, bytesPerSecond: 0 } } }), "active");

  assert.match(html, /<span class="count">Bandwidth: 0 B\/s<\/span>/);
  assert.doesNotMatch(html, /dl-eta/);
});

test("active downloads: words a longer time left in minutes or hours", () => {
  const left = (bytesLeft) =>
    activeRow(
      section(page({ installs: { lumia: { ...DOWNLOADING, downloadedBytes: 0, totalBytes: bytesLeft, bytesPerSecond: 1_000_000 } } }), "active"),
      "lumia",
    ).match(/class="dl-eta">([^<]*)</)[1];

  assert.equal(left(59_000_000), "~59s remaining");
  assert.equal(left(61_000_000), "~2m remaining");
  assert.equal(left(7_200_000_000), "~2h remaining");
});

test("active downloads: shows only MB done, and no time left, when the total or speed is unknown", () => {
  const noTotal = activeRow(section(page({ installs: { lumia: { ...DOWNLOADING, percent: null, totalBytes: null } } }), "active"), "lumia");
  const noSpeed = activeRow(section(page({ installs: { lumia: { ...DOWNLOADING, bytesPerSecond: null } } }), "active"), "lumia");

  assert.match(noTotal, /class="install-status"[^>]*>Downloading… · 14\.2 MB</);
  assert.doesNotMatch(noTotal, /dl-eta/);
  assert.match(noSpeed, /Downloading 68% · 14\.2 MB \/ 21\.0 MB</);
  assert.doesNotMatch(noSpeed, /dl-eta/);
});

test("active downloads: the section head shows the bandwidth of every running download", () => {
  const html = section(
    page({ installs: { lumia: DOWNLOADING, novapad: { ...DOWNLOADING, bytesPerSecond: 1_400_000, update: true } } }),
    "active",
  );

  assert.match(html, /<span class="count">Bandwidth: 4\.8 MB\/s<\/span>/);
});

// NOV-108: the bandwidth comes only from the engine's own speeds (no speed
// test), so with no speed known the head shows an empty figure, not a count.
test("active downloads: the section head shows Bandwidth: -- while no speed is known", () => {
  const html = section(page({ installs: { lumia: { ...DOWNLOADING, bytesPerSecond: null } } }), "active");

  assert.match(html, /<span class="count">Bandwidth: --<\/span>/);
  assert.doesNotMatch(html, /running/);
});

test("active downloads: a paused download adds nothing to the bandwidth", () => {
  const paused = { ...DOWNLOADING, state: "paused", bytesPerSecond: null };
  const pausedOnly = section(page({ installs: { lumia: paused } }), "active");
  const withOther = section(page({ installs: { lumia: paused, novapad: { ...DOWNLOADING, bytesPerSecond: 1_400_000 } } }), "active");

  assert.match(pausedOnly, /<span class="count">Bandwidth: --<\/span>/);
  assert.match(withOther, /<span class="count">Bandwidth: 1\.4 MB\/s<\/span>/);
});

test("active downloads: the section head shows Bandwidth: -- when nothing is downloading", () => {
  const html = section(page({}), "active");

  assert.match(html, /<span class="count">Bandwidth: --<\/span>/);
  assert.match(html, /Nothing is downloading\./);
});

// NOV-145: with no live engine speed, the head shows the cached Cloudflare
// speed test (speedtest.js), so it always has a figure or a clear reason.
const head = (overrides) => section(page(overrides), "active").match(/<span class="count">([^<]*)<\/span>/)[1];
const LINE_OK = { status: "ok", bytesPerSecond: 52_300_000, offline: false };

test("NOV-145: idle, the head shows the speed-test figure, labelled as a speed test", () => {
  const html = section(page({ lineSpeed: LINE_OK }), "active");

  assert.match(html, /<span class="count">Bandwidth: 52\.3 MB\/s \(speed test\)<\/span>/);
  assert.match(html, /Nothing is downloading\./);
});

test("NOV-145: while the first speed test runs, or before it starts, the head says Testing…", () => {
  assert.equal(head({ lineSpeed: { status: "testing", bytesPerSecond: null, offline: false } }), "Bandwidth: Testing…");
  assert.equal(head({ lineSpeed: { status: "pending", bytesPerSecond: null, offline: false } }), "Bandwidth: Testing…");
});

test("NOV-145: while a later speed test runs, the head keeps the last figure", () => {
  assert.equal(head({ lineSpeed: { status: "testing", bytesPerSecond: 52_300_000, offline: false } }), "Bandwidth: 52.3 MB/s (speed test)");
});

test("NOV-145: a failed speed test shows Offline or Unavailable, never --", () => {
  assert.equal(head({ lineSpeed: { status: "failed", bytesPerSecond: null, offline: true } }), "Bandwidth: Offline");
  assert.equal(head({ lineSpeed: { status: "failed", bytesPerSecond: null, offline: false } }), "Bandwidth: Unavailable");
});

test("NOV-145: a failed re-test keeps the last good figure and says it is stale", () => {
  assert.equal(
    head({ lineSpeed: { status: "failed", bytesPerSecond: 52_300_000, offline: false } }),
    "Bandwidth: 52.3 MB/s (speed test, stale)",
  );
});

test("NOV-145: during a download the engine's live speed takes precedence over the speed test", () => {
  const installs = { lumia: DOWNLOADING, novapad: { ...DOWNLOADING, bytesPerSecond: 1_400_000, update: true } };

  assert.equal(head({ installs, lineSpeed: LINE_OK }), "Bandwidth: 4.8 MB/s");
});

test("NOV-145: a download with no live speed yet (first second, paused) shows the speed-test figure", () => {
  assert.equal(head({ installs: { lumia: { ...DOWNLOADING, bytesPerSecond: null } }, lineSpeed: LINE_OK }), "Bandwidth: 52.3 MB/s (speed test)");
  assert.equal(
    head({ installs: { lumia: { ...DOWNLOADING, state: "paused", bytesPerSecond: null } }, lineSpeed: LINE_OK }),
    "Bandwidth: 52.3 MB/s (speed test)",
  );
});

test("NOV-145: with no speed-test figure yet, a paused or starting download says the test waits for downloads, not Testing…", () => {
  const pending = { status: "pending", bytesPerSecond: null, offline: false };
  for (const install of [{ ...DOWNLOADING, state: "paused", bytesPerSecond: null }, { ...DOWNLOADING, bytesPerSecond: null }, { state: "starting" }]) {
    assert.equal(head({ installs: { lumia: install }, lineSpeed: pending }), "Bandwidth: Waiting for downloads", install.state);
  }
});

test("NOV-145: hasActiveInstall is true only while an install or update runs or is paused", () => {
  assert.equal(view.hasActiveInstall({}), false);
  assert.equal(view.hasActiveInstall({ lumia: { state: "done" }, novapad: { state: "error" } }), false);
  for (const state of ["starting", "downloading", "paused", "verifying", "installing"]) {
    assert.equal(view.hasActiveInstall({ lumia: { state } }), true, state);
  }
});

test("active downloads: shows the platform the download is for", () => {
  const installs = { lumia: DOWNLOADING };

  assert.match(activeRow(section(page({ installs, platform: "windows" }), "active"), "lumia"), /<span class="dl-platform">Windows<\/span>/);
  assert.match(activeRow(section(page({ installs, platform: "mac" }), "active"), "lumia"), /<span class="dl-platform">macOS<\/span>/);
  assert.doesNotMatch(activeRow(section(page({ installs, platform: null }), "active"), "lumia"), /dl-platform/);
});

test("active downloads: draws the speed graph from the last speeds, highest at the top", () => {
  const row = activeRow(section(page({ installs: { lumia: { ...DOWNLOADING, speeds: [0, 2, 4] } } }), "active"), "lumia");

  assert.match(row, /<svg class="dl-spark" viewBox="0 0 96 16" aria-hidden="true"><path d="M1 15L48 8.5L95 2"\/><\/svg>/);
});

test("active downloads: draws no speed graph until two speeds are known", () => {
  for (const speeds of [undefined, [5]]) {
    const row = activeRow(section(page({ installs: { lumia: { ...DOWNLOADING, speeds } } }), "active"), "lumia");
    assert.doesNotMatch(row, /dl-spark/);
  }
});

test("active downloads: a download can be paused or cancelled", () => {
  const row = activeRow(section(page({ installs: { lumia: DOWNLOADING } }), "active"), "lumia");

  assert.match(row, /<button class="btn btn-secondary" type="button" data-action="pause" data-slug="lumia"><svg class="icon" data-icon="pause"[^>]*>.*?<\/svg>Pause<\/button>/);
  assert.match(row, /<button class="btn dl-cancel" type="button" data-action="cancel" data-slug="lumia" aria-label="Cancel download"><svg class="icon" data-icon="close"[^>]*>.*?<\/svg><\/button>/);
  assert.doesNotMatch(row, /data-action="resume"|disabled/);
});

test("active downloads: a paused download says Paused, can be resumed or cancelled, and shows no time left", () => {
  const html = page({ installs: { novapad: { ...DOWNLOADING, state: "paused", bytesPerSecond: null, update: true } } });
  const row = activeRow(section(html, "active"), "novapad");

  assert.match(row, /class="install-status"[^>]*>Paused 68% · 14\.2 MB \/ 21\.0 MB</);
  assert.match(row, /data-action="resume" data-slug="novapad"><svg class="icon" data-icon="play"[^>]*>.*?<\/svg>Resume<\/button>/);
  assert.match(row, /data-action="cancel" data-slug="novapad"/);
  assert.doesNotMatch(row, /data-action="pause"|dl-eta/);
  assert.deepEqual(slugsIn(section(html, "pending")), ["novagitx"], "a paused update is still active, not pending");
  assert.match(html, /class="dl-chip">1 active download</);
});

test("active downloads: offers no Pause or Cancel once the download is over, as the engine refuses them", () => {
  for (const state of ["starting", "verifying", "installing"]) {
    const row = activeRow(section(page({ installs: { lumia: { state, percent: null } } }), "active"), "lumia");
    assert.doesNotMatch(row, /data-action=/, state);
    assert.match(row, /<button class="btn btn-primary" type="button" disabled aria-busy="true"><span class="spinner" aria-hidden="true"><\/span>Installing…<\/button>/, state);
  }
});

test("pending updates: a cancelled update is pending again, with its Update button", () => {
  const html = page({ installs: { novapad: { state: "cancelled", update: true } } });

  assert.deepEqual(slugsIn(section(html, "active")), []);
  assert.match(section(html, "pending"), /data-action="update" data-slug="novapad"><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Update<\/button>/);
  assert.match(section(html, "pending"), />2 ready</);
});

const pendingCard = (html, slug) => {
  const start = html.indexOf(`class="dl-card" data-slug="${slug}"`);
  assert.notEqual(start, -1, `pending card ${slug} rendered`);
  return html.slice(start, html.indexOf("</article>", start));
};

test("pending updates: each card has a closed View Changelog button", () => {
  const card = pendingCard(section(page(), "pending"), "novagitx");

  assert.match(
    card,
    /<button class="btn btn-secondary" type="button" data-action="changelog" data-slug="novagitx" aria-expanded="false"><svg class="icon" data-icon="list"[^>]*>.*?<\/svg>View changelog<\/button>/,
  );
  assert.doesNotMatch(card, /dl-changelog/);
});

test("pending updates: an open changelog says it is loading until the release notes arrive", () => {
  const card = pendingCard(section(page({ changelogs: { novagitx: { open: true, state: "loading" } } }), "pending"), "novagitx");

  assert.match(card, /aria-expanded="true"><svg class="icon" data-icon="list"[^>]*>.*?<\/svg>View changelog</);
  assert.match(card, /<div class="dl-changelog"[^>]*><p class="dl-changelog-head">Release notes<\/p><p class="muted">Loading release notes…<\/p><\/div>/);
});

test("pending updates: an open changelog lists the release notes, one point per line, as text", () => {
  const notes = "- Interactive rebase timeline.\n\n* Faster <b>diffs</b>.\n• Fixed SSH forwarding.\nPlain line.";
  const card = pendingCard(
    section(page({ changelogs: { novagitx: { open: true, state: "ready", version: "1.9.0", notes } } }), "pending"),
    "novagitx",
  );

  assert.match(card, /<p class="dl-changelog-head">Release notes · v1\.9\.0<\/p>/);
  assert.match(
    card,
    /<ul><li>Interactive rebase timeline\.<\/li><li>Faster &lt;b&gt;diffs&lt;\/b&gt;\.<\/li><li>Fixed SSH forwarding\.<\/li><li>Plain line\.<\/li><\/ul>/,
  );
  assert.doesNotMatch(card, /<b>/);
});

test("pending updates: an open changelog says so when the release has no notes", () => {
  for (const notes of [null, "  \n "]) {
    const card = pendingCard(
      section(page({ changelogs: { novagitx: { open: true, state: "ready", version: null, notes } } }), "pending"),
      "novagitx",
    );
    assert.match(card, /<p class="dl-changelog-head">Release notes<\/p><p class="muted">This release has no release notes\.<\/p>/);
  }
});

test("pending updates: an open changelog shows why the release notes could not be read, as text", () => {
  const card = pendingCard(
    section(page({ changelogs: { novagitx: { open: true, state: "error", message: "download failed: <HTTP 404>" } } }), "pending"),
    "novagitx",
  );

  assert.match(card, /<p class="install-status error" role="alert">Could not read the release notes: download failed: &lt;HTTP 404&gt;<\/p>/);
});

test("pending updates: a closed changelog shows nothing, even once read", () => {
  const card = pendingCard(
    section(page({ changelogs: { novagitx: { open: false, state: "ready", version: "1.9.0", notes: "x" } } }), "pending"),
    "novagitx",
  );

  assert.match(card, /aria-expanded="false"/);
  assert.doesNotMatch(card, /dl-changelog/);
});

// The release notes behind View Changelog, read with the engine's
// release_notes command only when a changelog is first opened.

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

function changelogSetup() {
  const calls = [];
  let changes = 0;
  const changelogs = createChangelogs({
    invoke: (command, args) => {
      const d = deferred();
      calls.push({ command, args, ...d });
      return d.promise;
    },
    onChange: () => changes++,
  });
  return { calls, changelogs, changes: () => changes };
}

test("changelog: has nothing open before View Changelog is pressed, and reads nothing", () => {
  const { calls, changelogs } = changelogSetup();

  assert.deepEqual(changelogs.states(), {});
  assert.equal(calls.length, 0);
});

test("changelog: opening reads the release notes from the engine, loading until they arrive", async () => {
  const { calls, changelogs, changes } = changelogSetup();

  changelogs.toggle("novagitx");
  assert.deepEqual(changelogs.states(), { novagitx: { open: true, state: "loading" } });
  assert.equal(changes(), 1);
  assert.deepEqual(
    calls.map(({ command, args }) => ({ command, args })),
    [{ command: "release_notes", args: { productId: "novagitx" } }],
  );

  calls[0].resolve({ version: "1.9.0", notes: "- Rebase timeline." });
  await tick();
  assert.deepEqual(changelogs.states(), { novagitx: { open: true, state: "ready", version: "1.9.0", notes: "- Rebase timeline." } });
  assert.equal(changes(), 2);
});

test("changelog: pressing again closes it, and reopening does not read the notes again", async () => {
  const { calls, changelogs } = changelogSetup();
  changelogs.toggle("novagitx");
  calls[0].resolve({ version: "1.9.0", notes: "x" });
  await tick();

  changelogs.toggle("novagitx");
  assert.equal(changelogs.states().novagitx.open, false);
  changelogs.toggle("novagitx");

  assert.deepEqual(changelogs.states().novagitx, { open: true, state: "ready", version: "1.9.0", notes: "x" });
  assert.equal(calls.length, 1);
});

test("changelog: closing while loading keeps it closed when the notes arrive", async () => {
  const { calls, changelogs } = changelogSetup();
  changelogs.toggle("novagitx");
  changelogs.toggle("novagitx");

  calls[0].resolve({ version: "1.9.0", notes: "x" });
  await tick();

  assert.deepEqual(changelogs.states().novagitx, { open: false, state: "ready", version: "1.9.0", notes: "x" });
});

test("changelog: shows the engine's message when the notes cannot be read, and tries again when reopened", async () => {
  const { calls, changelogs } = changelogSetup();
  changelogs.toggle("novagitx");

  calls[0].reject("download failed: HTTP 404");
  await tick();
  assert.deepEqual(changelogs.states().novagitx, { open: true, state: "error", message: "download failed: HTTP 404" });

  changelogs.toggle("novagitx");
  changelogs.toggle("novagitx");
  assert.equal(calls.length, 2);
  assert.deepEqual(changelogs.states().novagitx, { open: true, state: "loading" });
});

test("changelog: says the notes could not be read when the engine gives no message", async () => {
  const { calls, changelogs } = changelogSetup();
  changelogs.toggle("novagitx");

  calls[0].reject(new Error(""));
  await tick();

  assert.equal(changelogs.states().novagitx.message, "The release notes could not be read.");
});

test("changelog: treats an answer without text version or notes as none", async () => {
  const { calls, changelogs } = changelogSetup();
  changelogs.toggle("novagitx");
  changelogs.toggle("novapad");

  calls[0].resolve(undefined);
  calls[1].resolve({ version: 19, notes: ["x"] });
  await tick();

  assert.deepEqual(changelogs.states().novagitx, { open: true, state: "ready", version: null, notes: null });
  assert.deepEqual(changelogs.states().novapad, { open: true, state: "ready", version: null, notes: null });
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
  const button = html.match(/<button class="nav-item" type="button" data-view="downloads"[^>]*>([\s\S]*?)<\/button>/);

  assert.ok(button, "Downloads & updates nav button exists");
  assert.match(button[1], /<span class="nav-label">Downloads &amp; updates<\/span>/);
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
  for (const selector of [
    ".dl-summary",
    ".dl-card",
    ".dl-row",
    ".dl-chip",
    ".dl-new",
    ".nav-badge",
    ".dl-auto",
    ".dl-size",
    ".dl-ago",
    ".dl-eta",
    ".dl-platform",
    ".dl-spark",
    ".dl-cancel",
    ".dl-controls",
    ".dl-changelog",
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

// NOV-133: in the real app the engine's install-progress events never reached
// the page. Tauri 2 refuses a core command such as plugin:event|listen unless a
// capability in src-tauri/capabilities grants it to the window, and the app had
// none, so listen() rejected with "Command plugin:event|listen not allowed by
// ACL" and every download stayed at "Starting…" with "Bandwidth: --".

const tauriDir = new URL("../../src-tauri/", import.meta.url);

// The permissions the app's capability files grant to its main window (the
// window tauri.conf.json declares, labelled "main" when it sets no label).
function grantedToMainWindow() {
  const config = JSON.parse(readFileSync(new URL("tauri.conf.json", tauriDir), "utf8"));
  const label = config.app.windows[0].label ?? "main";
  const folder = new URL("capabilities/", tauriDir);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(new URL(name, folder), "utf8")))
    .filter((capability) => capability.windows?.includes(label) || capability.windows?.includes("*"))
    .flatMap((capability) => capability.permissions ?? []);
}

// window.__TAURI__.event.listen as the app's own capabilities let it work:
// refused as Tauri refuses it unless the main window may listen to events.
function tauriListen() {
  const granted = grantedToMainWindow();
  const allowed = granted.includes("core:event:allow-listen") || granted.includes("core:event:default");
  return async (event, handler) => {
    if (!allowed) throw "Command plugin:event|listen not allowed by ACL";
    tauriListen.emit = (payload) => handler({ event, payload });
    return () => {};
  };
}

test("NOV-133: the app's capabilities let the main window listen to and stop listening to install progress", () => {
  const granted = grantedToMainWindow();

  assert.ok(granted.includes("core:event:allow-listen") || granted.includes("core:event:default"), "listen granted");
  assert.ok(granted.includes("core:event:allow-unlisten") || granted.includes("core:event:default"), "unlisten granted");
});

async function engineRun() {
  tauriListen.emit = undefined;
  const installer = createInstaller({
    invoke: () => new Promise(() => {}), // The engine is still downloading.
    listen: tauriListen(),
    onChange: () => {},
    onInstalled: () => {},
  });
  installer.install("lumia");
  await tick();
  const emit = (payload) => tauriListen.emit?.({ productId: "lumia", state: "downloading", ...payload });
  return { emit, now: () => section(page({ installs: installer.states() }), "active") };
}

test("NOV-133: engine progress reaches the active card: percent, MB, speed graph and time left", async () => {
  const { emit, now } = await engineRun();

  emit({ percent: 40, downloadedBytes: 8_400_000, totalBytes: 21_000_000, bytesPerSecond: 4_200_000 });
  emit({ percent: 68, downloadedBytes: 14_200_000, totalBytes: 21_000_000, bytesPerSecond: 4_800_000 });
  const row = activeRow(now(), "lumia");

  assert.match(row, /class="install-status"[^>]*>Downloading 68% · 14\.2 MB \/ 21\.0 MB</);
  assert.match(row, /<progress class="install-progress" max="100" value="68"/);
  assert.match(row, /<span class="dl-eta">~2s remaining<\/span>/);
  assert.match(row, /<svg class="dl-spark"/);
});

test("NOV-133: Bandwidth shows the engine's speed once measured, and -- during the first second", async () => {
  const { emit, now } = await engineRun();

  emit({ percent: 2, downloadedBytes: 420_000, totalBytes: 21_000_000, bytesPerSecond: null });
  assert.match(now(), /<span class="count">Bandwidth: --<\/span>/);
  assert.match(activeRow(now(), "lumia"), /Downloading 2% · 420 KB \/ 21\.0 MB</);

  emit({ percent: 23, downloadedBytes: 4_830_000, totalBytes: 21_000_000, bytesPerSecond: 4_800_000 });
  assert.match(now(), /<span class="count">Bandwidth: 4\.8 MB\/s<\/span>/);
});
