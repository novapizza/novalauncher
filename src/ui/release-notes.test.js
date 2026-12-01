// View Changelog with the changelog text of the product's GitHub release (NOV-109).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { releaseBodyHtml } from "./release-body.js";
import { createChangelogs } from "./changelog.js";
import { renderView } from "./view.js";

// A release body is untrusted: whoever can edit the release writes it.
const HOSTILE = [
  "<script>alert(1)</script>",
  '<img src=x onerror="alert(1)">',
  "<a href=\"javascript:alert(1)\">click</a>",
  "<iframe src=https://evil.test></iframe>",
  "<style>body{display:none}</style>",
].join("\n");

// Every real tag in the output is one the renderer writes, with no attribute
// (so no event handler, href, src or style can come from the body).
const ALLOWED_TAGS = new Set(["p", "ul", "li", "h4", "strong", "code"]);
function assertOnlySafeTags(html) {
  for (const [tag, name, attributes] of html.matchAll(/<\/?([a-zA-Z][\w-]*)([^>]*)>/g)) {
    assert.ok(ALLOWED_TAGS.has(name), `unexpected tag ${tag}`);
    assert.equal(attributes, "", `attributes on ${tag}`);
  }
}

test("release body: hostile HTML is shown as text, never as markup", () => {
  const html = releaseBodyHtml(HOSTILE);

  assertOnlySafeTags(html);
  assert.doesNotMatch(html, /<(script|img|a|iframe|style)\b/i);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test("release body: markdown headings become small headings", () => {
  assert.equal(releaseBodyHtml("## What's Changed\n### Fixes"), "<h4>What&#39;s Changed</h4><h4>Fixes</h4>");
});

test("release body: bullet lines become one list, other lines paragraphs", () => {
  assert.equal(
    releaseBodyHtml("Intro line.\n\n* Faster open\n- Smaller download\n+ Dark icons\n\nThanks!"),
    "<p>Intro line.</p><ul><li>Faster open</li><li>Smaller download</li><li>Dark icons</li></ul><p>Thanks!</p>",
  );
});

test("release body: bold and inline code are kept, still escaped inside", () => {
  assert.equal(
    releaseBodyHtml("**Full Changelog**: use `npm <i>` now"),
    "<p><strong>Full Changelog</strong>: use <code>npm &lt;i&gt;</code> now</p>",
  );
});

// The launcher opens no links: a link in the webview would replace the app.
test("release body: markdown links show their text only, never a link or its URL", () => {
  const html = releaseBodyHtml("- Fix by @dev in [#12](https://github.com/x/y/pull/12)\n[click me](javascript:alert(1))");

  assertOnlySafeTags(html);
  assert.equal(html, "<ul><li>Fix by @dev in #12</li></ul><p>click me</p>");
  assert.doesNotMatch(html, /javascript:/i);
});

test("release body: an empty body renders nothing", () => {
  for (const body of ["", "  \n\n ", null, undefined]) assert.equal(releaseBodyHtml(body), "");
});

// changelog.js: the engine's release_notes answer now carries `changelog`.

const tick = () => new Promise((resolve) => setImmediate(resolve));

function openChangelog(answer) {
  const changelogs = createChangelogs({ invoke: async () => answer, onChange: () => {} });
  changelogs.toggle("novapdf");
  return tick().then(() => changelogs.states().novapdf);
}

const LINK = "https://github.com/novapizza/novapdf/releases/tag/v0.3.0";

test("changelog: keeps the GitHub release text the engine read", async () => {
  assert.deepEqual(await openChangelog({ version: "0.3.0", notes: LINK, changelog: "## Fixes\n- Faster open." }), {
    open: true,
    state: "ready",
    version: "0.3.0",
    notes: LINK,
    changelog: "## Fixes\n- Faster open.",
  });
});

test("changelog: has no GitHub release text when the engine found none", async () => {
  for (const changelog of [null, undefined, 12, ["x"]]) {
    assert.deepEqual(await openChangelog({ version: "0.3.0", notes: LINK, changelog }), {
      open: true,
      state: "ready",
      version: "0.3.0",
      notes: LINK,
    });
  }
});

// The open changelog on a Pending Updates card.

const hue = { tile: "#1E1525", c300: "#F0ABFC", c500: "#D946EF", c700: "#A21CAF", g0: "#FAE8FF", g1: "#E879F9", g2: "#C026D3" };
const product = {
  slug: "novapdf",
  name: "NovaQuire",
  group: "dev",
  badge: null,
  blurb: "PDFs.",
  short: "A PDF tool.",
  platforms: ["mac", "windows"],
  launch: { status: "known", windows: { appId: "io.novapdf.app", productName: "NovaQuire" } },
  version: { status: "unchecked" },
  icon: { glyph: "braces", hue },
};

function openPanel(changelog) {
  const html = renderView("downloads", {
    snapshot: { groups: [{ id: "dev", title: "Developer tools", description: "" }], products: [product] },
    state: { filter: "all", query: "" },
    versions: { novapdf: "0.3.0" },
    installed: { novapdf: { version: "0.2.0", location: "" } },
    installs: {},
    changelogs: { novapdf: { open: true, ...changelog } },
    themeChoice: "system",
  });
  const start = html.indexOf('<div class="dl-changelog"');
  assert.notEqual(start, -1, "changelog panel rendered");
  return html.slice(start, html.indexOf("</article>", start));
}

test("changelog panel: shows the GitHub release text instead of the release link", () => {
  const panel = openPanel({ state: "ready", version: "0.3.0", notes: LINK, changelog: "## Fixes\n- Faster open." });

  assert.match(panel, /<p class="dl-changelog-head">Release notes · v0\.3\.0<\/p>/);
  assert.match(panel, /<div class="dl-changelog-body"><h4>Fixes<\/h4><ul><li>Faster open\.<\/li><\/ul><\/div>/);
  assert.doesNotMatch(panel, /releases\/tag/);
});

// Not found, private repo, rate limit, timeout or error: the engine sends no
// changelog, and the card shows the release link as before.
test("changelog panel: falls back to the release link when there is no GitHub release text", () => {
  const panel = openPanel({ state: "ready", version: "0.3.0", notes: LINK });

  assert.match(panel, /<ul><li>https:\/\/github\.com\/novapizza\/novapdf\/releases\/tag\/v0\.3\.0<\/li><\/ul>/);
  assert.doesNotMatch(panel, /dl-changelog-body|role="alert"/);
});

test("changelog panel: a hostile GitHub release body cannot inject markup", () => {
  const panel = openPanel({ state: "ready", version: "0.3.0", notes: LINK, changelog: HOSTILE });

  assertOnlySafeTagsInBody(panel);
  assert.doesNotMatch(panel, /<(script|img|a|iframe|style)\b/i);
});

const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");

function cssRule(selector) {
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

// A long release text scrolls inside the card, and long words or URLs wrap
// instead of widening it. Colours come from the theme variables (checked for
// both themes by the .dl- rule test in downloads.test.js).
test("changelog panel: long release text wraps and scrolls inside the card", () => {
  const body = cssRule(".dl-changelog-body");

  assert.ok(body["max-height"], "max-height set");
  assert.equal(body["overflow-y"], "auto");
  assert.equal(body["overflow-wrap"], "anywhere");
});

test("changelog panel: release text headings stand out in the theme's text colour", () => {
  assert.equal(cssRule(".dl-changelog-body h4").color, "var(--text)");
});

function assertOnlySafeTagsInBody(panel) {
  const body = panel.match(/<div class="dl-changelog-body">([\s\S]*)<\/div><\/div>$/);
  assert.ok(body, "release text rendered");
  assertOnlySafeTags(body[1]);
}
