// NOV-162: the launcher self-update UI. The Settings page's Launcher updates
// panel (every state, and the Check for updates control) and the top bar
// notice that points to it. The state store and the notice text are tested in
// selfupdate.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import catalog from "./catalog.data.js";
import { renderView } from "./view.js";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");

function settings(launcherUpdate) {
  return renderView("settings", { snapshot: catalog, state: { filter: "all", query: "" }, versions: {}, themeChoice: "system", launcherUpdate });
}

// The Launcher updates panel of the Settings page.
function panel(launcherUpdate) {
  const match = settings(launcherUpdate).match(/<fieldset class="panel launcher-update"[^>]*>([\s\S]*?)<\/fieldset>/);
  assert.ok(match, "Settings has a Launcher updates panel");
  return match[1];
}

// The Check for updates button's tag.
function checkButton(body) {
  const match = body.match(/<button [^>]*data-action="launcher-check"[^>]*>/);
  assert.ok(match, "the panel has a Check for updates button");
  return match[0];
}

const at = (state, extra = {}) => ({ state, currentVersion: "0.1.0", ...extra });

test("NOV-162: Settings has a Launcher updates panel after Theme and Auto-update, which stay unchanged", () => {
  const page = settings(at("idle"));
  const theme = page.indexOf('class="panel theme-choice"');
  const auto = page.indexOf('class="panel update-choice"');
  const launcher = page.indexOf('class="panel launcher-update"');

  assert.ok(theme >= 0 && auto > theme && launcher > auto, "Theme, Auto-update, then Launcher updates");
  assert.match(page, /<legend>Launcher updates<\/legend>/);
  assert.match(page, /name="auto-update"/, "the NOV-096 switch is still there");
});

test("NOV-162: the panel shows the running version and a Check for updates button", () => {
  const body = panel(at("idle"));

  assert.match(body, /NovaLauncher <span class="mono">v0\.1\.0<\/span>/);
  assert.match(body, />Check for updates<\/button>/);
  assert.doesNotMatch(checkButton(body), /disabled/);
});

test("NOV-162: before any state is known the panel still offers the check", () => {
  const body = panel(null);

  assert.doesNotMatch(checkButton(body), /disabled/);
  assert.doesNotMatch(body, /undefined|null/);
});

test("NOV-162: up to date says so", () => {
  assert.match(panel(at("upToDate")), /NovaLauncher is up to date\./);
});

test("NOV-162: while checking, the check button is busy and cannot be pressed again", () => {
  const body = panel(at("checking"));

  assert.match(checkButton(body), /disabled/);
  assert.match(checkButton(body), /aria-busy="true"/);
  assert.match(body, /Checking…/);
});

test("NOV-162: an available update shows its version, its release notes and Install update", () => {
  const body = panel(at("available", { version: "0.2.0", notes: "- Faster start\n- **New** icons" }));

  assert.match(body, /Version <span class="mono">v0\.2\.0<\/span> is available\./);
  assert.match(body, /<li>Faster start<\/li>/);
  assert.match(body, /<strong>New<\/strong>/);
  assert.match(body, /<button class="btn btn-primary" type="button" data-action="launcher-download">[\s\S]*?Install update<\/button>/);
  assert.doesNotMatch(checkButton(body), /disabled/);
});

test("NOV-162: release notes and versions from the feed are shown as text, never as HTML", () => {
  const body = panel(at("available", { version: '0.2.0"><img src=x>', notes: "<script>alert(1)</script>" }));

  assert.doesNotMatch(body, /<script>|<img/);
  assert.match(body, /&lt;script&gt;/);
});

test("NOV-162: an update without notes shows no notes block", () => {
  assert.doesNotMatch(panel(at("available", { version: "0.2.0", notes: null })), /launcher-notes/);
});

test("NOV-162: a download shows a progress bar with its percent, and no actions to press", () => {
  const body = panel(at("downloading", { version: "0.2.0", percent: 42, downloadedBytes: 4_200_000, totalBytes: 10_000_000 }));

  assert.match(body, /<progress class="install-progress" max="100" value="42"/);
  assert.match(body, /Downloading <span class="mono">v0\.2\.0<\/span> 42%/);
  assert.doesNotMatch(body, /data-action="launcher-download"|data-action="launcher-install"/);
  assert.match(checkButton(body), /disabled/);
});

test("NOV-162: a download of unknown size shows a bar without a value", () => {
  const body = panel(at("downloading", { version: "0.2.0", percent: null, downloadedBytes: 0, totalBytes: null }));

  assert.match(body, /<progress class="install-progress" max="100" aria-label="[^"]*"><\/progress>/);
  assert.match(body, /Downloading <span class="mono">v0\.2\.0<\/span>…/);
});

test("NOV-162: a downloaded update is ready, with Restart to update", () => {
  const body = panel(at("ready", { version: "0.2.0" }));

  assert.match(body, /Restart NovaLauncher to finish the update/);
  assert.match(body, /<button class="btn btn-primary" type="button" data-action="launcher-install">[\s\S]*?Restart to update<\/button>/);
});

test("NOV-162: installing shows a busy state and nothing to press", () => {
  const body = panel(at("installing", { version: "0.2.0" }));

  assert.match(body, /Installing <span class="mono">v0\.2\.0<\/span>…/);
  assert.match(body, /aria-busy="true"/);
  assert.doesNotMatch(body, /data-action="launcher-download"|data-action="launcher-install"/);
  assert.match(checkButton(body), /disabled/);
});

test("NOV-162: an error is shown as an alert, as text, and the check can be tried again", () => {
  const body = panel(at("error", { message: "Could not check for launcher updates: <offline>" }));

  assert.match(body, /<p class="install-status error" role="alert">Could not check for launcher updates: &lt;offline&gt;<\/p>/);
  assert.doesNotMatch(checkButton(body), /disabled/);
});

test("NOV-162: a build without a feed says so and offers no check", () => {
  const body = panel(at("unconfigured"));

  assert.match(body, /This build of NovaLauncher has no update feed/);
  assert.match(checkButton(body), /disabled/);
});

// The top bar notice, as written in index.html.
function notice() {
  const match = html.match(/<button [^>]*id="launcher-update"[^>]*>[\s\S]*?<\/button>/);
  assert.ok(match, "index.html has the launcher update notice");
  return match[0];
}

test("NOV-162: the top bar has a hidden notice button that opens Settings", () => {
  const tag = notice();
  const topbar = html.match(/<header class="topbar" id="topbar">([\s\S]*?)<\/header>/)[1];

  assert.ok(topbar.includes(tag), "the notice is in the top bar, not the sidebar");
  assert.match(tag, /class="launcher-update-notice"/);
  assert.match(tag, /type="button"/);
  assert.match(tag, /data-view="settings"/);
  assert.match(tag, /\shidden[\s>]/, "hidden until main.js has a state to show, so first paint is unchanged");
});

// Declarations of the first rule whose selector list is exactly `selector`.
function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "m"));
  assert.ok(match, `rule ${selector} exists`);
  return match[1];
}

// Custom properties a theme block sets.
function themeVars(theme) {
  const match = css.match(new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`));
  assert.ok(match, `theme ${theme} exists`);
  return [...match[1].matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]);
}

test("NOV-162: the notice and the panel take their colours from both themes", () => {
  for (const selector of [".launcher-update-notice", ".launcher-update-notice:hover", ".launcher-notes"]) {
    const body = rule(selector);
    const used = [...body.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]).filter((n) => !/^--(radius|font)/.test(n));

    assert.ok(used.length >= 1, `${selector} sets a colour from a theme variable`);
    assert.doesNotMatch(body, /#[0-9a-f]{3,8}\b|rgba?\(/i, `${selector} uses theme variables, not raw colours`);
    for (const theme of ["dark", "light"]) {
      for (const name of used) assert.ok(themeVars(theme).includes(name), `${theme} theme sets ${name}`);
    }
  }
});

test("NOV-162: the notice sits at the right of the top bar and never wraps", () => {
  const body = rule(".launcher-update-notice");

  assert.match(body, /margin-left:\s*auto/);
  assert.match(body, /white-space:\s*nowrap/);
});

test("NOV-162: the hidden notice takes no room", () => {
  assert.match(rule(".launcher-update-notice[hidden]"), /display:\s*none/);
});
