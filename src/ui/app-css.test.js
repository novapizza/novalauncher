import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");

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

test("card name stays on one line and is never clipped or ellipsised", () => {
  const name = rule(".card-title h3");

  assert.equal(name["white-space"], "nowrap");
  assert.equal(name["text-overflow"], undefined);
  assert.equal(name.overflow, undefined);
  assert.equal(name.flex, "none");
});

test("card tagline moves under the name when both do not fit on one line", () => {
  assert.equal(rule(".card-title")["flex-wrap"], "wrap");
});

test("card tagline wraps instead of being cut off", () => {
  const blurb = rule(".blurb");

  assert.equal(blurb["white-space"], undefined);
  assert.equal(blurb["text-overflow"], undefined);
  assert.equal(blurb.overflow, undefined);
});

// Custom properties set by the theme block whose selector ends with `[data-theme="<theme>"]`.
function themeVars(theme) {
  const match = css.match(new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`));
  assert.ok(match, `theme ${theme} exists`);
  return [...match[1].matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]);
}

test("installed status pill takes its colours from both themes", () => {
  const pill = rule(".status-pill.installed");
  const used = [...Object.values(pill).join(" ").matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]);

  assert.ok(used.length >= 2, "pill sets its colours from theme variables");
  for (const theme of ["dark", "light"]) {
    for (const name of used) assert.ok(themeVars(theme).includes(name), `${theme} theme sets ${name}`);
  }
});

test("Update pill and the filled Launch and Update buttons take their colours from both themes", () => {
  for (const selector of [".status-pill.update", ".btn-update", ".btn-primary"]) {
    const body = rule(selector);
    const values = Object.values(body).join(" ");
    const used = [...values.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]);

    assert.ok(body.background && body.color, `${selector} sets a background and a text colour`);
    assert.doesNotMatch(values, /#[0-9a-f]{3,8}\b|rgba?\(/i, `${selector} uses theme variables, not raw colours`);
    for (const theme of ["dark", "light"]) {
      for (const name of used) assert.ok(themeVars(theme).includes(name), `${theme} theme sets ${name}`);
    }
  }
});

test("install progress, success and error take their colours from both themes", () => {
  const rules = [...css.matchAll(/(^|\})\s*([^{}]*\.install-[^{}]*)\{([^}]*)\}/gm)];
  assert.ok(rules.length >= 3, "install state rules exist");
  for (const selector of [".install-status.success", ".install-status.error", ".install-progress"]) {
    assert.ok(rules.some((m) => m[2].includes(selector)), `rule for ${selector}`);
  }
  for (const [, , selector, body] of rules) {
    assert.doesNotMatch(body, /#[0-9a-f]{3,8}\b|rgba?\(/i, `${selector.trim()} uses theme variables, not raw colours`);
    for (const [, name] of body.matchAll(/var\((--[\w-]+)\)/g)) {
      if (name.startsWith("--radius")) continue;
      for (const theme of ["dark", "light"]) assert.ok(themeVars(theme).includes(name), `${theme} theme sets ${name}`);
    }
  }
});

test("auto-update switch takes its colours from both themes", () => {
  for (const selector of [".switch", ".switch input"]) {
    const values = Object.values(rule(selector)).join(" ");
    const used = [...values.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]);

    assert.ok(used.length >= 1, `${selector} sets its colour from a theme variable`);
    assert.doesNotMatch(values, /#[0-9a-f]{3,8}\b|rgba?\(/i, `${selector} uses theme variables, not raw colours`);
    for (const theme of ["dark", "light"]) {
      for (const name of used) assert.ok(themeVars(theme).includes(name), `${theme} theme sets ${name}`);
    }
  }
});

// Value a theme block gives a custom property.
function themeValue(theme, name) {
  const match = css.match(new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`));
  assert.ok(match, `theme ${theme} exists`);
  const value = match[1].match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  assert.ok(value, `${theme} theme sets ${name}`);
  return value[1].trim().toLowerCase();
}

test("pending card version box stands out from the card, hovered or not, in both themes", () => {
  const background = rule(".dl-versions").background;
  const used = background.match(/^var\((--[\w-]+)\)$/);

  assert.ok(used, ".dl-versions takes its background from a theme variable");
  for (const theme of ["dark", "light"]) {
    const box = themeValue(theme, used[1]);
    assert.notEqual(box, themeValue(theme, "--card"), `${theme}: version box differs from the card`);
    assert.notEqual(box, themeValue(theme, "--card-hover"), `${theme}: version box differs from the hovered card`);
  }
});

test("card grid changes how many cards fit per row with the window width", () => {
  assert.match(rule(".card-grid")["grid-template-columns"], /^repeat\(auto-(fill|fit), minmax\(\d+(\.\d+)?rem, 1fr\)\)$/);
});
