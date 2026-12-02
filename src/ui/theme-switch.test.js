// NOV-159: the theme switch in the sidebar. Three icon buttons that set the
// same choice as the Settings Theme card, through theme.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { icon } from "./icons.js";
import { renderView } from "./view.js";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");

// The sidebar's theme group and its buttons, as written in index.html.
function themeGroup() {
  const match = html.match(/<div class="theme-switch" role="group" aria-label="Theme">([\s\S]*?)<\/div>/);
  assert.ok(match, "the sidebar has a Theme group");
  return match[1];
}

function themeButtons() {
  return [...themeGroup().matchAll(/<button ([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs, inner]) => ({
    attrs,
    inner: inner.trim(),
    attr: (name) => attrs.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1],
  }));
}

// Declarations of the first rule whose selector list is exactly `selector`.
function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "m"));
  assert.ok(match, `rule ${selector} exists`);
  return Object.fromEntries(
    match[1]
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]),
  );
}

function themeVars(theme) {
  const match = css.match(new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`));
  assert.ok(match, `theme ${theme} exists`);
  return [...match[1].matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]);
}

test("NOV-159: the sidebar has Match system, Light and Dark buttons with the monitor, sun and moon icons", () => {
  const buttons = themeButtons();

  assert.deepEqual(
    buttons.map((b) => [b.attr("data-theme-choice"), b.inner]),
    [
      ["system", icon("monitor")],
      ["light", icon("sun")],
      ["dark", icon("moon")],
    ],
  );
});

test("NOV-159: the theme switch sits at the bottom of the sidebar, just above Settings", () => {
  const bottom = html.match(/<div class="nav nav-bottom">([\s\S]*?)<\/aside>/);
  assert.ok(bottom, "the sidebar has a bottom group");

  const group = bottom[1].indexOf('<div class="theme-switch"');
  const settings = bottom[1].indexOf('data-view="settings"');
  assert.ok(group >= 0, "the theme switch is in the bottom group");
  assert.ok(group < settings, "the theme switch comes before Settings");
});

test("NOV-159: each theme button is a keyboard-reachable button with a label, a tooltip and a pressed state", () => {
  const labels = { system: "Match system theme", light: "Light theme", dark: "Dark theme" };

  for (const b of themeButtons()) {
    const choice = b.attr("data-theme-choice");
    assert.equal(b.attr("type"), "button", `${choice}: a real button, in the tab order`);
    assert.equal(b.attr("tabindex"), undefined, `${choice}: not taken out of the tab order`);
    assert.equal(b.attr("class"), "theme-btn", `${choice}: styled as a theme button`);
    assert.equal(b.attr("aria-label"), labels[choice], `${choice}: named for screen readers`);
    assert.equal(b.attr("data-label"), labels[choice], `${choice}: the tooltip says the same`);
    assert.equal(b.attr("aria-pressed"), "false", `${choice}: a toggle, marked by main.js from the stored choice`);
  }
});

test("NOV-159: the sidebar offers exactly the choices of the Settings Theme card, and both mark the same one", () => {
  for (const choice of ["system", "light", "dark"]) {
    const settings = renderView("settings", { state: { filter: "all", query: "" }, versions: {}, themeChoice: choice });
    const radios = [...settings.matchAll(/name="theme" value="(\w+)"/g)].map((m) => m[1]);

    assert.deepEqual(themeButtons().map((b) => b.attr("data-theme-choice")), radios);
    assert.match(settings, new RegExp(`value="${choice}" checked`), `Settings marks ${choice}`);
  }
});

test("NOV-159: the theme buttons look like the sidebar: muted, hover and the active colours, from both themes", () => {
  assert.equal(rule(".theme-btn").color, "var(--muted)");
  assert.equal(rule(".theme-btn").background, "transparent");
  assert.equal(rule(".theme-btn:hover").color, "var(--text)");
  assert.equal(rule(".theme-btn:hover").background, "var(--card-hover)");
  assert.equal(rule('.theme-btn[aria-pressed="true"]').color, "var(--active-text)");
  assert.equal(rule('.theme-btn[aria-pressed="true"]').background, "var(--active-bg)");
  assert.equal(rule(".theme-btn svg").width, "18px", "a button icon, as NOV-135 sizes them");
  assert.equal(rule(".theme-btn svg").height, "18px");

  for (const [, selector, body] of css.matchAll(/(?:^|\})\s*([^{}]*\.theme-(?:btn|switch)[^{}]*)\{([^}]*)\}/gm)) {
    assert.doesNotMatch(body, /#[0-9a-f]{3,8}\b|rgba?\(/i, `${selector.trim()} uses theme variables, not raw colours`);
    for (const [, name] of body.matchAll(/var\((--[\w-]+)\)/g)) {
      if (name.startsWith("--radius") || name.startsWith("--font")) continue;
      for (const theme of ["dark", "light"]) assert.ok(themeVars(theme).includes(name), `${theme} theme sets ${name}`);
    }
  }
});

test("NOV-159: a theme button shows its tooltip on hover and on keyboard focus", () => {
  const tooltip = css.match(/(?:^|\})\s*\.theme-btn:hover::after,\s*\.theme-btn:focus-visible::after\s*\{([^}]*)\}/m);

  assert.ok(tooltip, "one rule shows the tooltip on hover and on keyboard focus");
  assert.match(tooltip[1], /content:\s*attr\(data-label\);/);
  assert.match(tooltip[1], /pointer-events:\s*none;/);
});

test("NOV-159: in the narrow icon rail the theme buttons stack in a column", () => {
  const rail = css.slice(css.indexOf("@media (max-width: 1099px)"));
  const match = rail.match(/\.theme-switch\s*\{([^}]*)\}/);

  assert.ok(match, "the rail has a .theme-switch rule");
  assert.match(match[1], /flex-direction:\s*column/);
});
