import { test } from "node:test";
import assert from "node:assert/strict";
import { toCatalog } from "./catalog.js";

const hue = {
  tile: "#1E1525",
  c300: "#F0ABFC",
  c500: "#D946EF",
  c700: "#A21CAF",
  g0: "#FAE8FF",
  g1: "#E879F9",
  g2: "#C026D3",
};

function product(overrides = {}) {
  return {
    slug: "novapad",
    repo: "novapad",
    name: "NovaPad",
    group: "dev",
    glyph: "braces",
    hue,
    tagline: { lead: "Words" },
    description: "d",
    blurb: "The editor.",
    short: "A fast editor.",
    long: "long text",
    uses: [],
    platforms: ["mac", "windows"],
    downloads: [],
    release: {
      baseUrl: "https://pub-d2278ebfc6e74887b1c58c069c7119e7.r2.dev",
      manifests: { mac: "latest-mac.yml", windows: "latest.yml" },
    },
    ...overrides,
  };
}

test("maps novasuite display fields in novasuite order and drops the rest", () => {
  const catalog = toCatalog([
    product({ slug: "novapad", name: "NovaPad", badge: "Beta" }),
    product({ slug: "lumia", name: "Lumia", group: "everyday" }),
  ]);

  assert.deepEqual(
    catalog.map((p) => [p.slug, p.name, p.group, p.badge, p.blurb, p.short, p.platforms]),
    [
      ["novapad", "NovaPad", "dev", "Beta", "The editor.", "A fast editor.", ["mac", "windows"]],
      ["lumia", "Lumia", "everyday", null, "The editor.", "A fast editor.", ["mac", "windows"]],
    ],
  );
  assert.equal("long" in catalog[0], false);
});

// The News & Changelog page (NOV-116) reads the releases of each app's
// repo in the novapizza GitHub organisation.
test("keeps the novapizza GitHub repo of each product", () => {
  const catalog = toCatalog([product({ repo: "novapad" }), product({ slug: "finder", repo: "NovaFinder" })]);

  assert.deepEqual(
    catalog.map((p) => p.repo),
    ["novapad", "NovaFinder"],
  );
});

// The repo name becomes part of a GitHub API URL path.
test("drops a repo that is not a plain GitHub repository name", () => {
  for (const repo of [undefined, "", ".hidden", "..", "nova pad", "novapad/../x", "nova%2fpad", "x".repeat(101), 42]) {
    const [entry] = toCatalog([product({ repo })]);

    assert.equal(entry.repo, null, String(repo));
  }
});

test("marks launch data as missing because novasuite has none yet (gap G1/G2)", () => {
  const [entry] = toCatalog([product()]);

  assert.deepEqual(entry.launch, { status: "missing" });
});

test("keeps the launch ids novasuite knows, per platform", () => {
  const [entry] = toCatalog([
    product({
      launch: {
        mac: { bundleId: "com.novapad.app" },
        windows: { appId: "com.novapad.app", productName: "NovaPad" },
      },
    }),
  ]);

  assert.deepEqual(entry.launch, {
    status: "known",
    mac: { bundleId: "com.novapad.app" },
    windows: { appId: "com.novapad.app", productName: "NovaPad" },
  });
});

test("drops a launch id that is not a short plain string", () => {
  const [entry] = toCatalog([
    product({
      launch: {
        mac: { bundleId: 42 },
        windows: { appId: "com.novapad.app", productName: "x".repeat(101) },
      },
    }),
  ]);

  assert.deepEqual(entry.launch, { status: "missing" });
});

test("leaves the version unchecked with its manifest URLs when a release exists (gap G5)", () => {
  const [entry] = toCatalog([product()]);

  assert.deepEqual(entry.version, {
    status: "unchecked",
    manifests: {
      mac: { url: "https://pub-d2278ebfc6e74887b1c58c069c7119e7.r2.dev/latest-mac.yml", format: "yaml" },
      windows: { url: "https://pub-d2278ebfc6e74887b1c58c069c7119e7.r2.dev/latest.yml", format: "yaml" },
    },
  });
});

test("infers the manifest format from the file extension like novasuite does", () => {
  const [entry] = toCatalog([
    product({
      release: { baseUrl: "https://example.test", manifests: { mac: "appcast.xml", windows: "latest.json" } },
    }),
  ]);

  assert.equal(entry.version.manifests.mac.format, "appcast");
  assert.equal(entry.version.manifests.windows.format, "json");
});

test("uses the manifest format novasuite sets over the file extension", () => {
  const [entry] = toCatalog([
    product({ release: { baseUrl: "https://example.test", manifests: { mac: "latest.yml" }, format: "json" } }),
  ]);

  assert.equal(entry.version.manifests.mac.format, "json");
});

test("marks a product without a release as unreleased (Cirrus)", () => {
  const [entry] = toCatalog([product({ slug: "cirrus", release: undefined })]);

  assert.deepEqual(entry.version, { status: "unreleased" });
});

test("does not keep a release manifest served over plain http", () => {
  const [entry] = toCatalog([
    product({ release: { baseUrl: "http://example.test", manifests: { mac: "latest-mac.yml" } } }),
  ]);

  assert.deepEqual(entry.version, { status: "unavailable" });
});

test("skips a product whose slug is not a safe identifier", () => {
  const catalog = toCatalog([product({ slug: "../evil" }), product({ slug: "lumia" })]);

  assert.deepEqual(
    catalog.map((p) => p.slug),
    ["lumia"],
  );
});

test("keeps the novasuite glyph and hue as the icon, drawn locally (gap G3)", () => {
  const [entry] = toCatalog([product()]);

  assert.deepEqual(entry.icon, { glyph: "braces", hue });
});

test("falls back to a monogram icon when a hue colour is not a hex colour", () => {
  const [entry] = toCatalog([product({ name: "NovaPad", hue: { ...hue, tile: "red;background:url(x)" } })]);

  assert.deepEqual(entry.icon, { monogram: "N" });
});
