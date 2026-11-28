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

test("card grid changes how many cards fit per row with the window width", () => {
  assert.match(rule(".card-grid")["grid-template-columns"], /^repeat\(auto-(fill|fit), minmax\(\d+(\.\d+)?rem, 1fr\)\)$/);
});
