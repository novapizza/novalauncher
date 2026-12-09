import { test } from "node:test";
import assert from "node:assert/strict";
import catalog from "./catalog.data.js";
import { renderView } from "./view.js";

const hue = { tile: "#1E1525", c300: "#F0ABFC", c500: "#D946EF", c700: "#A21CAF", g0: "#FAE8FF", g1: "#E879F9", g2: "#C026D3" };

function entry(overrides = {}) {
  return {
    slug: "novapad",
    name: "NovaPad",
    group: "dev",
    badge: null,
    blurb: "The editor.",
    short: "A fast editor.",
    platforms: ["mac", "windows", "linux"],
    launch: { status: "missing" },
    version: { status: "unchecked", manifests: { windows: { url: "https://r2.test/latest.yml", format: "yaml" } } },
    icon: { glyph: "braces", hue },
    ...overrides,
  };
}

const groups = [
  { id: "dev", title: "Developer tools", description: "Edit, version, debug and trace." },
  { id: "everyday", title: "Everyday utilities", description: "Small helpers for daily work." },
];

const snapshot = {
  groups,
  products: [
    entry(),
    entry({ slug: "nmtr", name: "nmtr", platforms: ["mac", "linux"], blurb: "Live network.", short: "Traceroute." }),
    entry({ slug: "lumia", name: "Lumia", group: "everyday", platforms: ["mac", "windows"], blurb: "Capture & share.", short: "Record your screen." }),
    entry({ slug: "cirrus", name: "Nova Cirrus", group: "everyday", badge: "Soon", platforms: ["web", "linux"], version: { status: "unreleased" }, icon: { glyph: "cloud", hue } }),
  ],
};

function apps(state = {}, versions = {}, installed = {}) {
  return renderView("apps", { snapshot, state: { filter: "all", query: "", ...state }, versions, installed, themeChoice: "system" });
}

function cardSlugs(html) {
  return [...html.matchAll(/<article class="app-card[^"]*" data-slug="([^"]+)"/g)].map((m) => m[1]);
}

function card(html, slug) {
  const start = html.indexOf(`data-slug="${slug}"`);
  assert.notEqual(start, -1, `card ${slug} rendered`);
  return html.slice(start, html.indexOf("</article>", start));
}

test("renders one section per novasuite group, in order, with its app count", () => {
  const html = apps();

  assert.ok(html.indexOf("Developer tools") < html.indexOf("Everyday utilities"));
  assert.match(html, /<h2>Developer tools<\/h2>/);
  assert.match(html, /<h2>Everyday utilities<\/h2>/);
  assert.equal((html.match(/>2 apps</g) ?? []).length, 2);
});

test("summarises how many apps are ready and how many are on the way", () => {
  assert.match(apps(), /4 apps, one family\. 3 ready to download, 1 on the way\./);
});

test("renders novasuite text as text, never as HTML", () => {
  const html = renderView("apps", {
    snapshot: { groups, products: [entry({ name: '<img src=x onerror="alert(1)">', short: "<script>x</script>" })] },
    state: { filter: "all", query: "" },
    versions: {},
    themeChoice: "system",
  });

  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test("filters by novasuite group", () => {
  assert.deepEqual(cardSlugs(apps({ filter: "everyday" })), ["lumia", "cirrus"]);
});

test("filters by platform", () => {
  assert.deepEqual(cardSlugs(apps({ filter: "linux" })), ["novapad", "nmtr", "cirrus"]);
});

test("matches the search query against name, blurb and short text, ignoring case", () => {
  assert.deepEqual(cardSlugs(apps({ query: "CAPTURE" })), ["lumia"]);
  assert.deepEqual(cardSlugs(apps({ query: "traceroute" })), ["nmtr"]);
  assert.deepEqual(cardSlugs(apps({ query: "nova" })), ["novapad", "cirrus"]);
});

test("hides a group section with no matching apps", () => {
  const html = apps({ filter: "web" });

  assert.doesNotMatch(html, /data-group="dev"/);
  assert.match(html, /data-group="everyday"/);
});

test("shows an empty state when no app matches", () => {
  assert.match(apps({ query: "zzz" }), /No apps match/);
});

test("says no Nova app was found when nothing is installed", () => {
  const html = apps({ filter: "installed" });

  assert.deepEqual(cardSlugs(html), []);
  assert.match(html, /No installed Nova apps were found on this computer/);
});

test("says no app matches, not that nothing is installed, when the search hides the installed apps", () => {
  const html = apps({ filter: "installed", query: "zzz" }, {}, { lumia: { version: "3.0.0", location: "" } });

  assert.deepEqual(cardSlugs(html), []);
  assert.match(html, /No apps match this filter or search/);
  assert.doesNotMatch(html, /No installed Nova apps were found/);
});

test("lists the installed apps under the Installed filter", () => {
  const html = apps({ filter: "installed" }, {}, { lumia: { version: "3.0.0", location: "" } });

  assert.deepEqual(cardSlugs(html), ["lumia"]);
});

test("shows an installed app as installed, with its version and no Install button", () => {
  const html = card(apps({}, { novapad: "1.6.18" }, { novapad: { version: "1.6.18", location: "" } }), "novapad");

  assert.match(html, /class="status-pill installed">Installed<\/span><\/div><span class="card-version mono"[^>]*>v1\.6\.18</);
  assert.doesNotMatch(html, /Install</);
  assert.doesNotMatch(html, /data-action="install"/);
  assert.doesNotMatch(html, /No launch data/);
});

test("shows an installed app without a known version as installed", () => {
  const html = card(apps({}, {}, { novapad: { version: "", location: "" } }), "novapad");

  assert.match(html, /class="status-pill installed"[^>]*>Installed</);
});

test("shows where an installed app is, as text", () => {
  const html = card(apps({}, {}, { novapad: { version: "1.6.18", location: 'C:\\Apps\\"NovaPad"' } }), "novapad");

  assert.match(html, /title="Installed in C:\\Apps\\&quot;NovaPad&quot;"/);
});

test("offers Install without the no-launch-data note when launch ids are known but the app is not installed", () => {
  const html = renderView("apps", {
    snapshot: { groups, products: [entry({ launch: { status: "known", windows: { appId: "a", productName: "NovaPad" } } })] },
    state: { filter: "all", query: "" },
    versions: {},
    installed: {},
    themeChoice: "system",
  });

  assert.match(card(html, "novapad"), /data-action="install"[^>]*><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Install</);
  assert.doesNotMatch(card(html, "novapad"), /No launch data/);
});

test("marks the active filter pill", () => {
  const html = apps({ filter: "mac" });

  assert.match(html, /data-filter="mac" aria-pressed="true"/);
  assert.match(html, /data-filter="all" aria-pressed="false"/);
});

test("offers Install, not Launch, while launch data is missing", () => {
  const html = card(apps(), "novapad");

  assert.match(html, /data-action="install" data-slug="novapad"[^>]*><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Install</);
  assert.match(html, /No launch data/);
  assert.doesNotMatch(html, /data-action="launch"/);
});

function installCard(install, installed = {}) {
  const html = renderView("apps", {
    snapshot,
    state: { filter: "all", query: "" },
    versions: {},
    installed,
    installs: install ? { novapad: install } : {},
    themeChoice: "system",
  });
  return card(html, "novapad");
}

test("idle: offers an enabled Install button and no install status", () => {
  const html = installCard(null);

  assert.match(html, /<button class="btn btn-primary" type="button" data-action="install" data-slug="novapad"[^>]*><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Install</);
  assert.doesNotMatch(html, /<button[^>]*data-action="install"[^>]*disabled/);
  assert.doesNotMatch(html, /class="install-/);
});

test("progress: shows the download percent on a bar and disables the button", () => {
  const html = installCard({ state: "downloading", percent: 42 });

  assert.match(html, /<progress class="install-progress" max="100" value="42"[^>]*><\/progress>/);
  assert.match(html, /class="install-status"[^>]*>Downloading 42%</);
  assert.match(html, /<button[^>]*disabled aria-busy="true"><span class="spinner" aria-hidden="true"><\/span>Installing…</);
  assert.doesNotMatch(html, /data-action="install"/);
});

test("progress: shows an indeterminate bar while the percent is not known", () => {
  for (const [install, label] of [
    [{ state: "starting", percent: null }, "Starting…"],
    [{ state: "downloading", percent: null }, "Downloading…"],
    [{ state: "verifying", percent: null }, "Verifying…"],
    [{ state: "installing", percent: null }, "Installing…"],
  ]) {
    const html = installCard(install);

    assert.match(html, /<progress class="install-progress" max="100"[^>]*><\/progress>/, install.state);
    assert.doesNotMatch(html, /<progress[^>]*value=/, install.state);
    assert.match(html, new RegExp(`class="install-status"[^>]*>${label}<`), install.state);
    assert.match(html, /<button[^>]*disabled aria-busy="true"><span class="spinner" aria-hidden="true"><\/span>Installing…</, install.state);
  }
});

test("success: says the app was installed and offers no Install button", () => {
  const html = installCard({ state: "done" });

  assert.match(html, /class="install-status success"[^>]*>Installed</);
  assert.doesNotMatch(html, /<progress/);
  assert.doesNotMatch(html, /<button/);
});

test("error: shows the message as text and offers Retry", () => {
  const html = installCard({ state: "error", message: 'download failed: <b>"404"</b>' });

  assert.match(html, /class="install-status error" role="alert"[^>]*>Install failed: download failed: &lt;b&gt;&quot;404&quot;&lt;\/b&gt;</);
  assert.match(html, /<button class="btn btn-primary" type="button" data-action="install" data-slug="novapad"[^>]*><svg class="icon" data-icon="rotate"[^>]*>.*?<\/svg>Retry</);
  assert.doesNotMatch(html, /<progress/);
  assert.doesNotMatch(html, /<b>/);
});

test("error: shortens a long message and keeps the whole text in its tooltip", () => {
  const message = `cannot install, missing data: ${"x".repeat(200)}`;
  const html = installCard({ state: "error", message });
  const shown = html.match(/class="install-status error"[^>]*>Install failed: ([^<]*)</)[1];

  assert.ok(shown.length <= 120, `shown ${shown.length} chars`);
  assert.ok(shown.endsWith("…"));
  assert.match(html, new RegExp(`class="install-status error"[^>]*title="Install failed: ${message}"`));
});

// NOV-205: an installer that ended with 0xC0000005 was probably stopped by
// Windows security software; the card says so, in full, and how to go on.
const BLOCKED = {
  state: "error",
  kind: "blocked-by-security",
  exitCode: "0xC0000005",
  message: "NovaPad-Setup-1.7.0.exe: the installer was stopped with exit code 0xC0000005; Windows security software (SmartScreen or Defender) probably blocked it",
};
const BLOCKED_TEXT =
  "Windows security software (SmartScreen or Defender antimalware, file reputation) probably blocked the installer (exit code 0xC0000005). " +
  "Check Windows Security &gt; Protection history and allow the file, or download the installer and run it yourself.";

test("error: blocked by security software says what probably happened and what to do, in full, and offers Retry", () => {
  const html = installCard(BLOCKED);

  assert.ok(html.includes(`role="alert" title="Install failed: ${BLOCKED_TEXT}">Install failed: ${BLOCKED_TEXT}</span>`), html);
  assert.match(html, /<button class="btn btn-primary" type="button" data-action="install" data-slug="novapad"[^>]*><svg class="icon" data-icon="rotate"[^>]*>.*?<\/svg>Retry</);
  assert.doesNotMatch(html, /…/);
});

test("error: a failed update blocked by security software is worded as an update", () => {
  const html = installedCard({ latest: "1.7.0", install: { ...BLOCKED, update: true } });

  assert.ok(html.includes(`>Update failed: ${BLOCKED_TEXT}</span>`), html);
});

test("error: any other failure keeps the engine's message", () => {
  const html = installCard({ state: "error", message: "NovaPad-Setup-1.7.0.exe: the installer ended with exit code: 2" });

  assert.match(html, />Install failed: NovaPad-Setup-1\.7\.0\.exe: the installer ended with exit code: 2</);
  assert.doesNotMatch(html, /Windows security|Protection history/);
});

// install.js clears "done" once detection has looked again; until then an
// installed app keeps the success status next to its detected version.
test("installed after success: shows the detected install with its version, and no button until detection ends", () => {
  const html = installCard({ state: "done" }, { novapad: { version: "1.6.18", location: "C:\\Apps\\NovaPad" } });

  assert.match(html, /class="status-pill installed">Installed<\/span><\/div><span class="card-version mono"[^>]*>v1\.6\.18</);
  assert.match(html, /title="Installed in C:\\Apps\\NovaPad"/);
  assert.match(html, /class="install-status success" role="status">Installed</);
  assert.doesNotMatch(html, /<button|<progress/);
});

const LAUNCH_IDS = { status: "known", mac: { bundleId: "com.novapad.app" }, windows: { appId: "com.novapad.app", productName: "NovaPad" } };

// The NovaPad card with launch ids, for an app on this computer.
function installedCard({ latest, version = "1.6.18", install, launch = LAUNCH_IDS, platform = "windows", slug = "novapad" } = {}) {
  const html = renderView("apps", {
    snapshot: { groups, products: [entry({ slug, launch })] },
    state: { filter: "all", query: "" },
    versions: latest ? { [slug]: latest } : {},
    installed: { [slug]: { version, location: "C:\\Apps\\NovaPad" } },
    installs: install ? { [slug]: install } : {},
    platform,
    themeChoice: "system",
  });
  return card(html, slug);
}

test("installed and up to date: shows its version and a filled Launch button", () => {
  const html = installedCard({ latest: "1.6.18" });

  assert.match(html, /class="status-pill installed">Installed<\/span><\/div><span class="card-version mono"[^>]*>v1\.6\.18</);
  assert.match(html, /<button class="btn btn-primary" type="button" data-action="launch" data-slug="novapad"><svg class="icon" data-icon="play"[^>]*>.*?<\/svg>Launch<\/button>/);
  assert.doesNotMatch(html, /data-action="(install|update)"/);
});

test("installed with a newer catalog version: shows Update with the new version and a filled Update button", () => {
  const html = installedCard({ latest: "1.7.0" });

  assert.match(html, /class="status-pill update">Update<\/span><\/div><span class="card-version mono new"[^>]*>v1\.7\.0</);
  assert.match(html, /class="card-version mono new" title="Installed v1\.6\.18 in C:\\Apps\\NovaPad"/);
  assert.match(html, /<button class="btn btn-update" type="button" data-action="update" data-slug="novapad"><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Update<\/button>/);
  assert.doesNotMatch(html, /data-action="(install|launch)"/);
  assert.doesNotMatch(html, /Installed · v/);
});

test("installed: offers Launch, not Update, while either version is unknown", () => {
  for (const [latest, version] of [
    [undefined, "1.6.18"],
    ["1.7.0", ""],
  ]) {
    const html = installedCard({ latest, version });

    assert.match(html, /class="status-pill installed"/, `${latest} vs ${version}`);
    assert.match(html, /data-action="launch"[^>]*><svg class="icon" data-icon="play"[^>]*>.*?<\/svg>Launch</, `${latest} vs ${version}`);
    assert.doesNotMatch(html, /data-action="update"|Update ·/, `${latest} vs ${version}`);
  }
});

test("installed without launch data: offers no Launch button, but still offers Update", () => {
  const missing = { status: "missing" };

  assert.doesNotMatch(installedCard({ latest: "1.6.18", launch: missing }), /<button/);
  assert.match(installedCard({ latest: "1.7.0", launch: missing }), /data-action="update"[^>]*><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Update</);
});

test("update in progress: shows the install engine's progress and disables the button", () => {
  const html = installedCard({ latest: "1.7.0", install: { state: "downloading", percent: 42, update: true } });

  assert.match(html, /<progress class="install-progress" max="100" value="42"[^>]*><\/progress>/);
  assert.match(html, /class="install-status"[^>]*>Downloading 42%</);
  assert.match(html, /<button class="btn btn-update" type="button" disabled aria-busy="true"><span class="spinner" aria-hidden="true"><\/span>Updating…<\/button>/);
  assert.doesNotMatch(html, /data-action=/);
});

test("update failed: shows the message as text and offers Retry", () => {
  const html = installedCard({ latest: "1.7.0", install: { state: "error", message: "signature check failed: <b>x</b>", update: true } });

  assert.match(html, /class="install-status error" role="alert" title="Update failed: signature check failed: &lt;b&gt;x&lt;\/b&gt;">Update failed: signature check failed: &lt;b&gt;x&lt;\/b&gt;</);
  assert.match(html, /<button class="btn btn-update" type="button" data-action="update" data-slug="novapad"><svg class="icon" data-icon="rotate"[^>]*>.*?<\/svg>Retry<\/button>/);
  assert.doesNotMatch(html, /<progress|data-action="launch"|<b>/);
});

test("update succeeded: says so and offers no button until detection has looked again", () => {
  const html = installedCard({ latest: "1.7.0", install: { state: "done", update: true } });

  assert.match(html, /class="install-status success" role="status">Updated</);
  assert.doesNotMatch(html, /<button|<progress/);
});

// install.js keeps an "error" state until the next install; detection may then
// find the app anyway (the installer placed it, or it was updated elsewhere).
test("installed and up to date after a failed install or update: offers Launch, not the old failure", () => {
  for (const install of [
    { state: "error", message: "installer exited with code 2" },
    { state: "error", message: "signature check failed", update: true },
  ]) {
    const html = installedCard({ latest: "1.6.18", install });

    assert.match(html, /data-action="launch"[^>]*><svg class="icon" data-icon="play"[^>]*>.*?<\/svg>Launch</, JSON.stringify(install));
    assert.doesNotMatch(html, /failed|Retry|data-action="(install|update)"/, JSON.stringify(install));
  }
});

test("installed and out of date after a failed first install: offers Update, not Install failed", () => {
  const html = installedCard({ latest: "1.7.0", install: { state: "error", message: "installer exited with code 2" } });

  assert.match(html, /<button class="btn btn-update" type="button" data-action="update" data-slug="novapad"><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Update<\/button>/);
  assert.doesNotMatch(html, /Install failed|Retry|data-action="install"/);
});

test("installed: offers Launch only with a launch id for this computer's OS", () => {
  const macOnly = { status: "known", mac: { bundleId: "com.novafinder.app" } };
  const windowsOnly = { status: "known", windows: { appId: "com.novapad.app", productName: "NovaPad" } };

  assert.match(installedCard({ latest: "1.6.18", launch: macOnly, platform: "mac" }), /data-action="launch"/);
  assert.doesNotMatch(installedCard({ latest: "1.6.18", launch: macOnly, platform: "windows" }), /<button/);
  assert.match(installedCard({ latest: "1.6.18", launch: windowsOnly, platform: "windows" }), /data-action="launch"/);
  assert.doesNotMatch(installedCard({ latest: "1.6.18", launch: windowsOnly, platform: "mac" }), /<button/);
  for (const platform of ["linux", null]) {
    assert.doesNotMatch(installedCard({ latest: "1.6.18", platform }), /<button/, String(platform));
  }
});

// The bundled novasuite snapshot's own cards, so the slug the card sends
// (NovaQuire's is still "novapdf") is the one that carries the launch ids.
function catalogCard(slug, { latest, install, platform }) {
  const html = renderView("apps", {
    snapshot: catalog,
    state: { filter: "all", query: "" },
    versions: { [slug]: latest },
    installed: { [slug]: { version: "1.6.18", location: "C:\\Apps\\Nova" } },
    installs: install ? { [slug]: install } : {},
    platform,
    themeChoice: "system",
  });
  return card(html, slug);
}

test("installed NovaProxy and NovaQuire: Launch on Windows and macOS with novasuite's ids, Update when out of date", () => {
  for (const [slug, name] of [
    ["novaproxy", "NovaProxy"],
    ["novapdf", "NovaQuire"],
  ]) {
    for (const platform of ["windows", "mac"]) {
      const upToDate = catalogCard(slug, { latest: "1.6.18", platform });
      assert.match(upToDate, new RegExp(`<h3 title="${name}">${name}</h3>`), slug);
      assert.match(upToDate, /class="status-pill installed">Installed<\/span><\/div><span class="card-version mono"[^>]*>v1\.6\.18</, `${slug} ${platform}`);
      assert.match(
        upToDate,
        new RegExp(`<button class="btn btn-primary" type="button" data-action="launch" data-slug="${slug}"><svg class="icon" data-icon="play"[^>]*>.*?</svg>Launch</button>`),
        `${slug} ${platform}`,
      );
      assert.doesNotMatch(upToDate, /data-action="(install|update)"/, `${slug} ${platform}`);

      const outdated = catalogCard(slug, { latest: "1.7.0", platform });
      assert.match(outdated, /data-action="update"[^>]*><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Update</, `${slug} ${platform}`);
      assert.doesNotMatch(outdated, /data-action="launch"/, `${slug} ${platform}`);

      const updating = catalogCard(slug, { latest: "1.7.0", platform, install: { state: "downloading", percent: 10, update: true } });
      assert.doesNotMatch(updating, /data-action=/, `${slug} ${platform}`);
    }
  }
});

test("shows the cached latest version beside the icon, with no Available tag", () => {
  // Not installed: Install already says it can be installed; the latest version is shown, none while unknown.
  assert.match(card(apps({}, { novapad: "2.4.1" }), "novapad"), /<span class="card-version mono" title="Latest version">v2\.4\.1<\/span>/);
  assert.doesNotMatch(card(apps(), "nmtr"), /status-pill|card-version|>Available</);
});

test("shows an unreleased app as coming soon, with Notify me and no install action", () => {
  const html = card(apps(), "cirrus");

  assert.match(html, /<span class="status-pill neutral">Coming soon<\/span>/);
  // The Coming soon tag carries it; the catalog badge "Soon" would repeat it.
  assert.doesNotMatch(html, /chip-badge/);
  assert.match(html, /<button class="btn btn-secondary" type="button" data-action="open-page" data-slug="cirrus"[^>]*><svg class="icon" data-icon="bell"[^>]*>.*?<\/svg>Notify me<\/button>/);
  assert.doesNotMatch(html, /data-action="install"/);
});

test("shows a version-unavailable state when the release cannot be checked", () => {
  const html = renderView("apps", {
    snapshot: { groups, products: [entry({ version: { status: "unavailable" } })] },
    state: { filter: "all", query: "" },
    versions: {},
    themeChoice: "system",
  });

  assert.match(card(html, "novapad"), /Version unavailable/);
});

test("abbreviates platforms like the design", () => {
  assert.match(card(apps(), "novapad"), />Mac · Win · Linux</);
  assert.match(card(apps(), "cirrus"), />Web · Linux</);
});

test("draws the novasuite glyph icon in the app's hue", () => {
  const html = card(apps(), "novapad");

  assert.match(html, /<svg[^>]*data-glyph="braces"/);
  assert.match(html, /fill="#1E1525"/);
});

test("falls back to a monogram icon when there is no glyph to draw", () => {
  const html = renderView("apps", {
    snapshot: { groups, products: [entry({ icon: { monogram: "N" } }), entry({ slug: "x", icon: { glyph: "unknown", hue } })] },
    state: { filter: "all", query: "" },
    versions: {},
    themeChoice: "system",
  });

  assert.match(card(html, "novapad"), /class="app-icon monogram"[^>]*>N</);
  assert.match(card(html, "x"), /class="app-icon monogram"[^>]*>N</);
});

test("home shows suite stats and a quick launch with nothing installed", () => {
  const html = renderView("home", { snapshot, state: { filter: "all", query: "" }, versions: {}, installed: {}, themeChoice: "system" });

  assert.match(html, /Small tools\./);
  assert.match(html, /<strong>4<\/strong>\s*<span>apps<\/span>/);
  assert.match(html, /<strong>3<\/strong>\s*<span>ready to download<\/span>/);
  assert.match(html, /Quick launch/);
  assert.match(html, /No installed Nova apps were found on this computer\./);
});

// The Downloads & Updates page and the News & Changelog page have their own
// tests (downloads.test.js, news.test.js).

test("settings marks the current theme choice", () => {
  const html = renderView("settings", { snapshot, state: { filter: "all", query: "" }, versions: {}, themeChoice: "dark" });

  assert.match(html, /value="dark" checked/);
  assert.doesNotMatch(html, /value="light" checked/);
});

test("falls back to the apps library for an unknown view", () => {
  const opts = { snapshot, state: { filter: "all", query: "" }, versions: {}, themeChoice: "system" };

  assert.equal(renderView("nope", opts), renderView("apps", opts));
});
