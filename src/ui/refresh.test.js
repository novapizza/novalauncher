import { test } from "node:test";
import assert from "node:assert/strict";
import * as refresh from "./refresh.js";
import { loadVersionCache, platformFromUserAgent, readCappedText, refreshVersions, saveVersionCache } from "./refresh.js";
import catalog from "./catalog.data.js";
import { renderView } from "./view.js";

function released(slug, manifests) {
  return { slug, version: { status: "unchecked", manifests } };
}

const yamlManifest = (url) => ({ url, format: "yaml" });

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
}

test("detects the desktop platform from the webview user agent", () => {
  assert.equal(platformFromUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"), "windows");
  assert.equal(platformFromUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"), "mac");
  assert.equal(platformFromUserAgent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15"), "linux");
  assert.equal(platformFromUserAgent("Mozilla/5.0 (iPhone)"), null);
});

test("fetches this platform's manifest and reads its latest version", async () => {
  const fetched = [];
  const result = await refreshVersions(
    [released("novapad", { mac: yamlManifest("https://r2.test/mac.yml"), windows: yamlManifest("https://r2.test/win.yml") })],
    {
      platform: "windows",
      fetchText: async (url) => {
        fetched.push(url);
        return "version: 2.4.1\n";
      },
    },
  );

  assert.deepEqual(fetched, ["https://r2.test/win.yml"]);
  assert.deepEqual(result, { versions: { novapad: "2.4.1" }, failed: [] });
});

test("does not fetch for unreleased apps or apps without a manifest for this platform", async () => {
  let calls = 0;
  const result = await refreshVersions(
    [{ slug: "cirrus", version: { status: "unreleased" } }, released("novafinder", { mac: yamlManifest("https://r2.test/m.yml") })],
    {
      platform: "windows",
      fetchText: async () => {
        calls++;
        return "";
      },
    },
  );

  assert.equal(calls, 0);
  assert.deepEqual(result, { versions: {}, failed: [] });
});

test("reports a failed manifest fetch and still refreshes the other apps", async () => {
  const result = await refreshVersions(
    [released("lumia", { windows: yamlManifest("https://down.test/l.yml") }), released("nmtr", { windows: yamlManifest("https://r2.test/n.yml") })],
    {
      platform: "windows",
      fetchText: async (url) => {
        if (url.includes("down.test")) throw new Error("offline");
        return "version: 1.2.0\n";
      },
    },
  );

  assert.deepEqual(result, { versions: { nmtr: "1.2.0" }, failed: ["lumia"] });
});

test("treats a manifest with no readable version as failed", async () => {
  const result = await refreshVersions([released("nmtr", { windows: yamlManifest("https://r2.test/n.yml") })], {
    platform: "windows",
    fetchText: async () => "not a manifest",
  });

  assert.deepEqual(result, { versions: {}, failed: ["nmtr"] });
});

test("reads each manifest's download size and release date along with its version, from the same fetch", async () => {
  let calls = 0;
  const result = await refresh.refreshManifests(
    [
      released("novapad", { windows: yamlManifest("https://r2.test/p.yml") }),
      released("nmtr", { windows: yamlManifest("https://r2.test/n.yml") }),
      released("lumia", { windows: yamlManifest("https://down.test/l.yml") }),
    ],
    {
      platform: "windows",
      fetchText: async (url) => {
        calls++;
        if (url.includes("down.test")) throw new Error("offline");
        if (url.endsWith("p.yml")) return "version: 1.7.0\nfiles:\n  - url: P.exe\n    size: 15\nreleaseDate: '2026-11-26T10:00:00.000Z'\n";
        return "version: 1.2.0\n";
      },
    },
  );

  assert.equal(calls, 3);
  assert.deepEqual(result, {
    versions: { novapad: "1.7.0", nmtr: "1.2.0" },
    releases: { novapad: { size: 15, releaseDate: "2026-11-26T10:00:00.000Z" } },
    failed: ["lumia"],
  });
});

// A body that records how many chunks were pulled and whether it was cancelled.
function trackedBody(chunks) {
  const seen = { pulled: 0, cancelled: false };
  const encoder = new TextEncoder();
  const stream = new ReadableStream(
    {
      pull(controller) {
        if (seen.pulled === chunks.length) return controller.close();
        controller.enqueue(encoder.encode(chunks[seen.pulled++]));
      },
      cancel() {
        seen.cancelled = true;
      },
    },
    { highWaterMark: 0 }, // Pull only when the reader asks.
  );
  return { stream, seen };
}

test("reads a manifest body that fits under the byte cap", async () => {
  assert.equal(await readCappedText(new Response("version: 2.4.1\n"), 100), "version: 2.4.1\n");
});

test("rejects a manifest whose Content-Length is over the cap without reading the body", async () => {
  const { stream, seen } = trackedBody(["version: 1.0.0\n"]);
  const response = new Response(stream, { headers: { "content-length": "101" } });

  await assert.rejects(readCappedText(response, 100), /too large/);
  assert.equal(seen.pulled, 0);
  assert.equal(seen.cancelled, true);
});

test("stops reading and cancels the stream once the body passes the cap", async () => {
  const { stream, seen } = trackedBody(["a".repeat(60), "b".repeat(60), "c".repeat(60), "d".repeat(60)]);

  await assert.rejects(readCappedText(new Response(stream), 100), /too large/);
  assert.equal(seen.pulled, 2);
  assert.equal(seen.cancelled, true);
});

test("counts the cap in bytes, not in characters", async () => {
  // 40 characters, 120 bytes in UTF-8.
  await assert.rejects(readCappedText(new Response("€".repeat(40)), 100), /too large/);
});

test("keeps characters split across chunks intact", async () => {
  const bytes = new TextEncoder().encode("v: 1€");
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 4));
      controller.enqueue(bytes.slice(4));
      controller.close();
    },
  });

  assert.equal(await readCappedText(new Response(stream), 100), "v: 1€");
});

test("keeps cached versions across launches", () => {
  const storage = fakeStorage();

  saveVersionCache(storage, { novapad: "2.4.1" });

  assert.deepEqual(loadVersionCache(storage), { novapad: "2.4.1" });
});

test("starts from an empty cache when the stored cache is corrupt", () => {
  assert.deepEqual(loadVersionCache(fakeStorage({ "novalauncher.versions.v1": "{oops" })), {});
});

test("drops cached entries with an unsafe slug or version", () => {
  const stored = JSON.stringify({ novapad: "2.4.1", "../x": "1.0.0", lumia: "<b>1</b>", nmtr: 3 });

  assert.deepEqual(loadVersionCache(fakeStorage({ "novalauncher.versions.v1": stored })), { novapad: "2.4.1" });
});

const MINUTE = 60_000;

// A version refresher on a fake clock that counts its reads.
function counted(read = async () => {}) {
  const clock = { now: 0 };
  const reads = [];
  const refresher = refresh.createVersionRefresher(
    () => {
      reads.push(clock.now);
      return read();
    },
    { now: () => clock.now },
  );
  return { clock, reads, refresher };
}

test("latest versions: a window shown before any read reads them", async () => {
  const { reads, refresher } = counted();

  await refresher.refreshIfStale();

  assert.deepEqual(reads, [0]);
});

test("latest versions: a window shown again within 15 minutes of the last read uses the cached ones", async () => {
  const { clock, reads, refresher } = counted();
  await refresher.refreshIfStale();

  clock.now = 15 * MINUTE - 1;
  await refresher.refreshIfStale();

  assert.deepEqual(reads, [0]);
});

test("latest versions: an ask within 15 minutes gets the last read's result, so the start-up check has one when focus read first", async () => {
  const { clock, refresher } = counted(async () => ({ ok: true, read: ["novapad"] }));
  await refresher.refreshIfStale(); // Focus came before the start-up check.

  clock.now = 1;

  assert.deepEqual(await refresher.refreshIfStale(), { ok: true, read: ["novapad"] });
});

test("latest versions: a window shown again 15 minutes or more after the last read reads them again", async () => {
  const { clock, reads, refresher } = counted();
  await refresher.refreshIfStale();

  clock.now = 15 * MINUTE;
  await refresher.refreshIfStale();
  clock.now = 40 * MINUTE;
  await refresher.refreshIfStale();

  assert.deepEqual(reads, [0, 15 * MINUTE, 40 * MINUTE]);
});

test("latest versions: a failed read reaches the caller and is retried 15 minutes later", async () => {
  let fail = true;
  const { clock, reads, refresher } = counted(async () => {
    if (fail) throw new Error("offline");
  });

  await assert.rejects(refresher.refreshIfStale(), /offline/);
  clock.now = 5 * MINUTE;
  await assert.rejects(refresher.refreshIfStale(), /offline/);
  fail = false;
  clock.now = 15 * MINUTE;
  await refresher.refreshIfStale();

  assert.deepEqual(reads, [0, 15 * MINUTE]);
});

test("release data: a later read keeps what it could not read and replaces what it read", () => {
  const earlier = { novapad: { size: 100, releaseDate: "2026-01-01T00:00:00.000Z" }, lumia: { size: 200 } };
  // novapad's manifest failed; lumia's was read again, now without release data; nmtr's was read.
  const later = { versions: { lumia: "3.0.2", nmtr: "1.0.6" }, releases: { nmtr: { size: 300 } } };

  assert.deepEqual(refresh.mergeReleases(earlier, later), {
    novapad: { size: 100, releaseDate: "2026-01-01T00:00:00.000Z" },
    nmtr: { size: 300 },
  });
  assert.deepEqual(earlier.lumia, { size: 200 }, "the earlier map is not changed");
});

// NOV-106: the launcher stays in the tray when its window is closed. Latest
// versions read only at start went stale, so every installed app compared
// equal to them and showed Launch even after a newer release.
test("launcher left running: a release published meanwhile turns Launch into Update when the window is shown again", async () => {
  const installed = { nmtr: { version: "0.1.3", location: "" }, novapad: { version: "1.6.18", location: "" } };
  const published = { nmtr: "0.1.3", novapad: "1.6.18", novagitx: "1.0.3" };
  let versions = {};
  const { clock, refresher } = counted(async () => {
    versions = { ...versions, ...published };
  });
  const cardOf = (slug) => {
    const html = renderView("apps", { snapshot: catalog, state: { filter: "all", query: "" }, versions, installed, platform: "windows" });
    const start = html.indexOf(`data-slug="${slug}"`);
    return html.slice(start, html.indexOf("</article>", start));
  };
  await refresher.refreshIfStale(); // At start.
  assert.match(cardOf("nmtr"), /Installed · v0\.1\.3<.*data-action="launch"/s);

  published.nmtr = "1.0.6";
  clock.now = 3 * 60 * MINUTE;
  await refresher.refreshIfStale(); // Window shown again from the tray.

  assert.match(cardOf("nmtr"), /Update · v1\.0\.6<.*data-action="update"[^>]*><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Update</s);
  assert.doesNotMatch(cardOf("nmtr"), /data-action="launch"/);
  assert.match(cardOf("novapad"), /Installed · v1\.6\.18<.*data-action="launch"[^>]*><svg class="icon" data-icon="play"[^>]*>.*?<\/svg>Launch</s);
  assert.match(cardOf("novagitx"), /Available · v1\.0\.3<.*data-action="install"[^>]*><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Install</s);
});

// NOV-120: the same scenario through the handler main.js runs on window focus
// and visibilitychange. Before NOV-106 that handler only looked up installed
// apps, so the latest versions stayed as read at start and the card kept Launch.
// Lets reads the handler started (it does not return them) finish.
const settled = () => new Promise((resolve) => setImmediate(resolve));

function trayLauncher() {
  const installed = { nmtr: { version: "0.1.3", location: "" } };
  const published = { nmtr: "0.1.3" };
  const app = { versions: {}, detections: 0, errors: [] };
  const { clock, reads, refresher } = counted(async () => {
    app.versions = { ...app.versions, ...published };
  });
  app.shown = refresh.createWindowShownHandler({
    detect: () => app.detections++,
    versionRefresher: refresher,
    log: { error: (...args) => app.errors.push(args) },
  });
  app.card = () => {
    const html = renderView("apps", { snapshot: catalog, state: { filter: "all", query: "" }, versions: app.versions, installed, platform: "windows" });
    const start = html.indexOf('data-slug="nmtr"');
    return html.slice(start, html.indexOf("</article>", start));
  };
  return { app, clock, reads, refresher, published };
}

test("window shown again: an installed app older than a release published meanwhile shows Update, not Launch", async () => {
  const { app, clock, reads, refresher, published } = trayLauncher();
  await refresher.refreshIfStale(); // Start-up read.
  assert.match(app.card(), /data-action="launch"/);

  published.nmtr = "1.0.6";
  clock.now = 3 * 60 * MINUTE;
  app.shown(); // Window shown again from the tray.
  await settled();

  assert.deepEqual(reads, [0, 3 * 60 * MINUTE], "the handler itself re-read the latest versions");
  assert.match(app.card(), /Update · v1\.0\.6<.*data-action="update"[^>]*><svg class="icon" data-icon="download"[^>]*>.*?<\/svg>Update</s);
  assert.doesNotMatch(app.card(), /data-action="launch"/);
});

test("window shown again: installed apps are looked up again", () => {
  const { app } = trayLauncher();

  app.shown();

  assert.equal(app.detections, 1);
});

test("window shown again: a failed re-read is logged, not thrown", async () => {
  const errors = [];
  const shown = refresh.createWindowShownHandler({
    detect: () => {},
    versionRefresher: { refreshIfStale: () => Promise.reject(new Error("offline")) },
    log: { error: (...args) => errors.push(args) },
  });

  shown();
  await settled();

  assert.equal(errors.length, 1);
  assert.equal(errors[0][0], "novalauncher: version refresh failed");
  assert.match(errors[0][1].message, /offline/);
});
