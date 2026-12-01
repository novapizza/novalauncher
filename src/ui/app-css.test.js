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

// The page background of a theme (--bg-art), with var(--bg) written out.
function backgroundArt(theme) {
  return themeValue(theme, "--bg-art").replace(/var\(--bg\)/g, () => themeValue(theme, "--bg"));
}

test("NOV-136: each theme paints its own Nova background, drawn in CSS with nothing to fetch", () => {
  // The rule for body alone, not the html, body one above it.
  const body = css.match(/\}\s*body\s*\{([^}]*)\}/);
  assert.ok(body, "rule body exists");
  assert.match(body[1], /(^|;)\s*background:\s*var\(--bg-art\);/);
  for (const theme of ["dark", "light"]) {
    const art = backgroundArt(theme);
    assert.match(art, /(radial|linear)-gradient\(/, `${theme}: the background is a gradient`);
    assert.doesNotMatch(art, /url\(|image-set\(|@import/i, `${theme}: the background loads nothing`);
  }
  assert.notEqual(backgroundArt("dark"), backgroundArt("light"));
});

test("NOV-136: dark is novasuite's night sky and light is its paper with a dot grid", () => {
  const dark = backgroundArt("dark");
  assert.match(dark, /radial-gradient\([^;]*#2b1f50[^;]*#120f1c[^;]*#07060b/, "violet glow fading to the deep void");
  assert.match(dark, /rgba\(196, 181, 253, 0?\.\d+\)/, "lavender haze");
  assert.match(dark, /rgba\(255, 255, 255, 0?\.\d+\) 0 1px, transparent 1\.5px\)[^,]*\/ \d+px \d+px/, "tiled stars");

  const light = backgroundArt("light");
  assert.match(light, /radial-gradient\(rgba\(28, 24, 48, 0?\.\d+\) 1px, transparent 1\.2px\) 0 0 \/ 26px 26px/, "dot grid");
  assert.match(light, /rgba\(255, 214, 140, 0?\.\d+\)/, "warm amber glow");
  assert.match(light, /rgba\(124, 58, 237, 0?\.\d+\)/, "violet glow");
});

// WCAG 2 relative luminance and contrast ratio.
function parseColour(text) {
  const hex = text.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1);
  const rgba = text.match(/^rgba?\(([^)]*)\)$/i);
  assert.ok(rgba, `colour ${text}`);
  const [r, g, b, a = 1] = rgba[1].split(",").map(Number);
  return [r, g, b, a];
}

function luminance([r, g, b]) {
  const lin = (c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Every colour the background can show at one point: each opaque colour, under
// any combination of its translucent layers (glows, haze, stars, dots).
function backgroundExtremes(art) {
  const colours = [...art.matchAll(/#[0-9a-f]{6}\b|rgba?\([^)]*\)/gi)].map((m) => parseColour(m[0]));
  const bases = colours.filter((c) => c[3] === 1);
  const overlays = colours.filter((c) => c[3] < 1).reverse(); // bottom layer first
  assert.ok(bases.length && overlays.length, "background has opaque and translucent colours");
  const result = [];
  for (const base of bases) {
    for (let mask = 0; mask < 1 << overlays.length; mask++) {
      let colour = base.slice(0, 3);
      overlays.forEach(([r, g, b, a], i) => {
        if (mask & (1 << i)) colour = colour.map((c, k) => c * (1 - a) + [r, g, b][k] * a);
      });
      result.push(colour);
    }
  }
  return result;
}

test("NOV-136: text, eyebrows and icons stay readable (4.5:1) everywhere on both backgrounds", () => {
  for (const theme of ["dark", "light"]) {
    const extremes = backgroundExtremes(backgroundArt(theme));
    for (const name of ["--text", "--muted", "--accent"]) {
      const fg = parseColour(themeValue(theme, name));
      const worst = Math.min(...extremes.map((bg) => contrast(fg, bg)));
      assert.ok(worst >= 4.5, `${theme}: ${name} reaches only ${worst.toFixed(2)}:1 on the background`);
    }
  }
});

test("NOV-136: cards, chips and the sidebar stay solid, so the background never shows under their text", () => {
  for (const theme of ["dark", "light"]) {
    for (const name of ["--card", "--card-hover", "--chip", "--sidebar"]) {
      assert.match(themeValue(theme, name), /^#[0-9a-f]{6}$/, `${theme}: ${name} is an opaque colour`);
    }
  }
});

// .btn is inline-flex with an icon first, so its baseline is the icon's bottom
// edge, not its label: on the sentence's baseline the button rides above the text.
test("NOV-141: the Browse all apps button in an empty state sits on the middle of its text line", () => {
  assert.equal(rule(".btn").display, "inline-flex");
  assert.equal(rule(".empty-state .btn")["vertical-align"], "middle");
});
