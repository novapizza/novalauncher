// Auto-update setting (NOV-096): persisted choice and background updates
// through the existing install engine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAutoUpdateTrigger, readAutoUpdate, saveAutoUpdate, startAutoUpdates } from "./autoupdate.js";
import { createInstaller } from "./install.js";
import { renderView } from "./view.js";

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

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

const products = [
  entry(),
  entry({ slug: "novagitx", name: "NovaGitX" }),
  entry({ slug: "nmtr", name: "nmtr" }),
  entry({ slug: "lumia", name: "Lumia" }),
];
const snapshot = { groups: [{ id: "dev", title: "Developer tools", description: "" }], products };

// NovaPad and NovaGitX are out of date, nmtr is up to date, Lumia is not installed.
const VERSIONS = { novapad: "1.7.0", novagitx: "1.9.0", nmtr: "1.4.0", lumia: "3.0.0" };
const INSTALLED = {
  novapad: { version: "1.6.18", location: "" },
  novagitx: { version: "1.8.2", location: "" },
  nmtr: { version: "1.4.0", location: "" },
};

function recorder() {
  const calls = [];
  return { calls, install: (slug, options) => calls.push([slug, options]) };
}

test("auto-update is off when nothing is saved or the saved value is unknown", () => {
  assert.equal(readAutoUpdate(fakeStorage()), false);
  assert.equal(readAutoUpdate(fakeStorage({ "novalauncher.autoUpdate": "maybe" })), false);
});

test("turning auto-update on is saved and read back; turning it off clears it", () => {
  const storage = fakeStorage();

  saveAutoUpdate(storage, true);
  assert.equal(readAutoUpdate(storage), true);

  saveAutoUpdate(storage, false);
  assert.equal(readAutoUpdate(storage), false);
  assert.equal("novalauncher.autoUpdate" in storage.data, false);
});

test("rejects a value that is not true or false without changing the setting", () => {
  const storage = fakeStorage({ "novalauncher.autoUpdate": "on" });

  assert.throws(() => saveAutoUpdate(storage, "off"), TypeError);
  assert.equal(readAutoUpdate(storage), true);
});

test("settings shows the auto-update switch off by default", () => {
  const html = renderView("settings", { snapshot, state: { filter: "all", query: "" }, versions: {}, themeChoice: "system" });

  assert.match(html, /<input type="checkbox" role="switch" name="auto-update">/);
  assert.match(html, /Update installed apps automatically/);
});

test("settings shows the auto-update switch on when it is saved on", () => {
  const html = renderView("settings", { snapshot, state: { filter: "all", query: "" }, versions: {}, themeChoice: "system", autoUpdate: true });

  assert.match(html, /<input type="checkbox" role="switch" name="auto-update" checked>/);
});

test("starts no update when auto-update is off", () => {
  const { calls, install } = recorder();

  const started = startAutoUpdates({ enabled: false, products, versions: VERSIONS, installed: INSTALLED, installs: {}, install });

  assert.deepEqual(started, []);
  assert.deepEqual(calls, []);
});

test("when on, updates each out-of-date installed app through the install engine", () => {
  const { calls, install } = recorder();

  const started = startAutoUpdates({ enabled: true, products, versions: VERSIONS, installed: INSTALLED, installs: {}, install });

  assert.deepEqual(started, ["novapad", "novagitx"]);
  assert.deepEqual(calls, [
    ["novapad", { update: true }],
    ["novagitx", { update: true }],
  ]);
});

test("when on, leaves alone an app that is updating, just updated, or whose update failed", () => {
  const { calls, install } = recorder();
  const more = [...products, entry({ slug: "novakey", name: "NovaKey" })];
  const versions = { ...VERSIONS, novakey: "2.0.0" };
  const installed = { ...INSTALLED, novakey: { version: "1.0.0", location: "" } };
  const installs = {
    novapad: { state: "downloading", percent: 10, update: true },
    novagitx: { state: "done", update: true },
    novakey: { state: "error", message: "boom", update: true },
  };

  const started = startAutoUpdates({ enabled: true, products: more, versions, installed, installs, install });

  assert.deepEqual(started, []);
  assert.deepEqual(calls, []);
});

test("a failed background update leaves the app installed with Update failed and Retry, and others still update", { timeout: 2000 }, async () => {
  const invoked = [];
  let settle;
  const finished = new Promise((resolve) => (settle = resolve));
  const installer = createInstaller({
    invoke: async (command, { productId }) => {
      invoked.push(productId);
      if (invoked.length === 2) setTimeout(settle, 0);
      if (productId === "novapad") throw new Error("hash mismatch");
    },
    listen: async () => () => {},
    onChange: () => {},
    onInstalled: () => new Promise(() => {}), // Detection has not looked again yet.
  });

  startAutoUpdates({ enabled: true, products, versions: VERSIONS, installed: INSTALLED, installs: installer.states(), install: installer.install });
  await finished;

  assert.deepEqual(invoked.sort(), ["novagitx", "novapad"]);
  const html = renderView("apps", {
    snapshot,
    state: { filter: "all", query: "" },
    versions: VERSIONS,
    installed: INSTALLED,
    installs: installer.states(),
    platform: "windows",
  });
  const novapad = html.slice(html.indexOf('data-slug="novapad"'), html.indexOf("</article>", html.indexOf('data-slug="novapad"')));
  assert.match(novapad, /Update failed: hash mismatch/);
  assert.match(novapad, /data-action="update" data-slug="novapad"><svg class="icon" data-icon="rotate"[^>]*>.*?<\/svg>Retry</);
  assert.match(novapad, />Update<.*>v1\.7\.0</s);
  const nmtr = html.slice(html.indexOf('data-slug="nmtr"'), html.indexOf("</article>", html.indexOf('data-slug="nmtr"')));
  assert.match(nmtr, /data-action="launch"/);
});

// NOV-101: the page shows the setting as the design's switch, not as text.
test("the Downloads & Updates page shows whether auto-update is on with its switch", () => {
  const opts = { snapshot, state: { filter: "all", query: "" }, versions: VERSIONS, installed: INSTALLED, installs: {}, themeChoice: "system" };

  assert.match(renderView("downloads", { ...opts, autoUpdate: true }), /name="auto-update" checked>/);
  assert.match(renderView("downloads", opts), /name="auto-update">/);
});

function counting() {
  const runs = { count: 0 };
  return { runs, trigger: createAutoUpdateTrigger(() => runs.count++) };
}

test("trigger: nothing starts before the startup check has ended, even after a detection", () => {
  const { runs, trigger } = counting();

  trigger.detectionEnded(true);
  trigger.settingChanged();

  assert.equal(runs.count, 0);
});

test("trigger: starts when the startup check ends after a successful detection", () => {
  const { runs, trigger } = counting();

  trigger.detectionEnded(true);
  trigger.checkEnded();

  assert.equal(runs.count, 1);
});

test("trigger: a failed first detection waits, and a later successful one starts updates", () => {
  const { runs, trigger } = counting();

  trigger.detectionEnded(false);
  trigger.checkEnded();
  trigger.settingChanged();
  assert.equal(runs.count, 0);

  trigger.detectionEnded(true);
  assert.equal(runs.count, 1);
});

test("trigger: every later successful detection, and turning the switch on, starts updates again", () => {
  const { runs, trigger } = counting();
  trigger.detectionEnded(true);
  trigger.checkEnded();

  trigger.detectionEnded(true);
  trigger.detectionEnded(false);
  trigger.settingChanged();

  assert.equal(runs.count, 3);
});
