import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as icons from "./icons.js";

const { icon } = icons;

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

test("NOV-135: an icon is an inline SVG on a 24px grid, hidden from screen readers", () => {
  const svg = icon("play");

  assert.match(svg, /^<svg class="icon" data-icon="play" viewBox="0 0 24 24" aria-hidden="true" focusable="false">.+<\/svg>$/);
  assert.match(svg, /<path d="[^"]+"\/>/);
});

test("NOV-135: asking for an icon the set does not have is an error, not an empty or broken SVG", () => {
  assert.throws(() => icon("no-such-icon"), /unknown icon: no-such-icon/);
  assert.throws(() => icon("toString"), /unknown icon: toString/);
});

test("NOV-135: every icon is plain shapes: no colour or fill of its own, and nothing fetched", () => {
  assert.ok(Array.isArray(icons.ICON_NAMES) && icons.ICON_NAMES.length > 0, "the set lists its icons");
  for (const name of icons.ICON_NAMES) {
    const svg = icon(name);
    const inner = svg.slice(svg.indexOf(">") + 1, svg.lastIndexOf("</svg>"));

    assert.match(inner, /^(<(path|circle|rect) [^<>]*\/>)+$/, `${name}: only paths, circles and rects`);
    assert.doesNotMatch(svg, /fill=|stroke=|style=|color|#[0-9a-f]{3}/i, `${name}: colour comes from the theme`);
    assert.doesNotMatch(svg, /href|url\(|https?:|<image|<use/i, `${name}: references nothing outside itself`);
  }
});

test("NOV-135: icons are drawn like novasuite's: 1.6 stroke in the text colour, round caps and joins, no fill", () => {
  const style = rule(".icon");

  assert.equal(style.fill, "none");
  assert.equal(style.stroke, "currentColor");
  assert.equal(style["stroke-width"], "1.6");
  assert.equal(style["stroke-linecap"], "round");
  assert.equal(style["stroke-linejoin"], "round");
});

test("NOV-135: the sidebar's icons are the set's own, written into index.html so they are in the first frame", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const navButton = (view) => {
    const match = html.match(new RegExp(`<button class="nav-item" type="button" data-view="${view}"[^>]*>([\\s\\S]*?)</button>`));
    assert.ok(match, `nav item ${view}`);
    return match[1].trim();
  };

  for (const [view, name] of [
    ["home", "home"],
    ["apps", "grid"],
    ["downloads", "download"],
    ["news", "news"],
    ["settings", "sliders"],
  ]) {
    assert.ok(navButton(view).startsWith(icon(name)), `${view} shows the ${name} icon`);
  }
  assert.equal(rule(".nav-item svg")["stroke-width"], undefined, "nav icons keep the set's stroke");
  assert.equal(rule(".nav-item svg").width, "20px");
});

test("NOV-159: the set has the monitor, sun and moon icons for the sidebar's theme switch", () => {
  for (const name of ["monitor", "sun", "moon"]) {
    assert.ok(icons.ICON_NAMES.includes(name), `the set lists ${name}`);
    assert.match(icon(name), new RegExp(`^<svg class="icon" data-icon="${name}" `));
  }
});

test("NOV-135: a button shows its icon at 18px before its label, centred on the text", () => {
  const button = rule(".btn");
  const inButton = rule(".btn .icon");

  assert.equal(button.display, "inline-flex");
  assert.equal(button["align-items"], "center");
  assert.equal(button["justify-content"], "center");
  assert.ok(button.gap, "space between icon and label");
  assert.equal(inButton.width, "18px");
  assert.equal(inButton.height, "18px");
});
