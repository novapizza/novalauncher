import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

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

// DESIGN.md, Overflow: a name or tagline longer than its column ends in "…";
// the whole text is in its title (view.test.js checks the title).
test("card name and tagline stay on one line and end in an ellipsis when too long", () => {
  for (const selector of [".card-title h3", ".blurb"]) {
    const style = rule(selector);
    assert.equal(style["white-space"], "nowrap", `${selector} never wraps`);
    assert.equal(style.overflow, "hidden", `${selector} clips`);
    assert.equal(style["text-overflow"], "ellipsis", `${selector} ends in an ellipsis`);
  }
  // The title column can shrink below its content, or the ellipsis never shows.
  assert.equal(rule(".card-title")["min-width"], "0");
});

test("card description is clamped to two lines and always reserves them", () => {
  const short = rule(".short");
  assert.equal(short["-webkit-line-clamp"], "2");
  assert.equal(short["min-height"], "40px", "two 20px lines");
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
      if (name.startsWith("--radius") || name.startsWith("--font")) continue;
      for (const theme of ["dark", "light"]) assert.ok(themeVars(theme).includes(name), `${theme} theme sets ${name}`);
    }
  }
});

test("auto-update switch takes its colours from both themes", () => {
  for (const selector of [".switch", ".switch input"]) {
    const values = Object.values(rule(selector)).join(" ");
    const used = [...values.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]).filter((n) => !/^--(radius|font)/.test(n));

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

test("NOV-136: dark is novasuite's night sky, quieter, and light is its paper with a dot grid", () => {
  const dark = backgroundArt("dark");
  // The December 2026 review cut the glow to 55% so cards stay apart from it.
  assert.match(dark, /radial-gradient\([^;]*rgba\(43, 31, 80, 0?\.55\)/, "violet glow at 55%");
  assert.match(dark, /rgba\(255, 255, 255, 0?\.\d+\) 0 1px, transparent 1\.5px\)[^,]*\/ \d+px \d+px/, "tiled stars");

  const light = backgroundArt("light");
  assert.match(light, /radial-gradient\(rgba\(28, 24, 48, 0?\.\d+\) 1px, transparent 1\.2px\) 0 0 \/ 26px 26px/, "dot grid");
  assert.match(light, /rgba\(255, 214, 140, 0?\.\d+\)/, "warm amber glow");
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
    for (const name of ["--text", "--text-2", "--muted", "--accent"]) {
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

// ---- Added with the December 2026 design review (DESIGN.md, section 10) ----

// The stylesheet with its two theme blocks taken out.
function outsideThemes() {
  return css.replace(/:root,\s*\[data-theme="dark"\]\s*\{[^}]*\}/, "").replace(/\[data-theme="light"\]\s*\{[^}]*\}/, "");
}

test("review: no raw colour anywhere outside the two theme blocks", () => {
  const rest = outsideThemes().replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(rest, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
});

test("review: no text is set in all caps", () => {
  assert.doesNotMatch(css, /text-transform:\s*uppercase/i);
});

test("review: mono is used only by the Data role", () => {
  // Comments and the @font-face declarations (which name the family) aside.
  const rest = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@font-face\s*\{[^}]*\}/g, "");
  assert.equal([...rest.matchAll(/var\(--font-mono\)/g)].length, 1, "--font-mono is read once");
  assert.match(rest, /--font-data:[^;]*var\(--font-mono\);/, "and that once is the Data role");
  assert.doesNotMatch(rest, /font-family:[^;]*(Mono|monospace)/i);
});

// Foreground and background pairs that carry text, by theme variable.
const TEXT_PAIRS = [
  ["--on-accent", "--accent", "primary button"],
  ["--btn-secondary-text", "--btn-secondary-bg", "secondary button"],
  ["--btn-update-text", "--btn-update-bg", "update button"],
  ["--success-text", "--success-bg", "installed tag"],
  ["--update-text", "--update-bg", "update tag"],
  ["--warning-text", "--warning-bg", "warning tag"],
  ["--danger-text", "--danger-bg", "error"],
  ["--badge-text", "--badge-bg", "badge"],
  ["--active-text", "--active-bg", "current nav item, pressed pill"],
  ["--muted", "--card", "placeholder on the search field"],
  ["--muted", "--chip", "muted text on an inset box"],
  ["--muted", "--sidebar", "sidebar labels"],
  ["--text-2", "--card", "descriptions"],
  ["--danger-text", "--card", "error on a card"],
  ["--update-text", "--card", "new version on a card"],
];

// Controls whose shape is the only cue: WCAG 1.4.11 asks 3:1. Pill and tag
// outlines are not here: their text identifies them.
const SHAPE_PAIRS = [
  ["--accent", "--card", "focus ring"],
  ["--accent", "--bg", "focus ring on the page"],
  ["--muted", "--card", "switch track, off"],
  ["--accent", "--card", "switch track, on"],
];

test("review: text on every button, tag and active state reaches 4.5:1, and control shapes 3:1, in both themes", () => {
  for (const theme of ["dark", "light"]) {
    const colour = (name) => parseColour(themeValue(theme, name));
    for (const [fg, bg, what] of TEXT_PAIRS) {
      const ratio = contrast(colour(fg), colour(bg));
      assert.ok(ratio >= 4.5, `${theme}: ${what} (${fg} on ${bg}) is ${ratio.toFixed(2)}:1`);
    }
    for (const [fg, bg, what] of SHAPE_PAIRS) {
      const ratio = contrast(colour(fg), colour(bg));
      assert.ok(ratio >= 3, `${theme}: ${what} (${fg} on ${bg}) is ${ratio.toFixed(2)}:1`);
    }
  }
});

test("review: each family ships latin, latin-ext and vietnamese subsets, read only when needed", () => {
  const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
  for (const family of ["Inter", "Space Grotesk", "JetBrains Mono"]) {
    const own = faces.filter((f) => f.includes(`font-family: "${family}"`));
    assert.equal(own.length, 3, `${family}: three subsets`);
    const vietnamese = own.find((f) => /vietnamese\.woff2/.test(f));
    assert.ok(vietnamese, `${family}: a vietnamese file`);
    // U+1EA0-1EF9 holds the stacked Vietnamese letters (ạ, ế, ở, ữ, ...).
    assert.match(vietnamese, /unicode-range:[^;]*U\+1EA0-1EF9/, `${family}: vietnamese range`);
    for (const face of own) {
      assert.match(face, /font-display:\s*swap/, `${family}: never blocks the first frame`);
      const file = face.match(/url\("([^"]+)"\)/)[1];
      assert.doesNotMatch(file, /^https?:/, `${family}: nothing from the network`);
      assert.ok(existsSync(new URL(`./${file}`, import.meta.url)), `${family}: ${file} is bundled`);
    }
  }
});
