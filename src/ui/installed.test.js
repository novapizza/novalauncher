import { test } from "node:test";
import assert from "node:assert/strict";
import catalog from "./catalog.data.js";
import { detectInstalled, loadInstalledCache, saveInstalledCache } from "./installed.js";
import { renderView } from "./view.js";
import { createInstaller } from "./install.js";

const novapad = { slug: "novapad", launch: { status: "known", windows: { appId: "com.novapad.app", productName: "NovaPad" } } };
const nmtr = { slug: "nmtr", launch: { status: "known", windows: { appId: "com.nmtr.app", productName: "nmtr" } } };
const novapdf = { slug: "novapdf", launch: { status: "known", mac: { bundleId: "io.novapdf.app" } } };
const cirrus = { slug: "cirrus", launch: { status: "missing" } };

// [DisplayName, DisplayVersion, InstallLocation, bundle id] of an Uninstall
// registry entry. Windows has no bundle id, so the shell sends "".
const program = (name, version = "", location = "") => [name, version, location, ""];

// [CFBundleName, CFBundleShortVersionString, path of the .app, CFBundleIdentifier]
// of a macOS app in /Applications or ~/Applications.
const macApp = (name, version, path, bundleId) => [name, version, path, bundleId];

test("finds a product whose Windows product name is an installed program", () => {
  const installed = detectInstalled([novapad, nmtr], [program("NovaPad", "1.6.18", "C:\\Apps\\NovaPad")]);

  assert.deepEqual(installed, { novapad: { version: "1.6.18", location: "C:\\Apps\\NovaPad" } });
});

test("finds a product listed with its version after the name", () => {
  const installed = detectInstalled([novapad], [program("NovaPad 1.6.18", "1.6.18")]);

  assert.deepEqual(installed, { novapad: { version: "1.6.18", location: "" } });
});

test("does not take another program whose name only starts with the product name", () => {
  const installed = detectInstalled([novapad], [program("NovaPadX"), program("NovaPad Helper")]);

  assert.deepEqual(installed, {});
});

test("ignores products without Windows launch ids", () => {
  const installed = detectInstalled([novapdf, cirrus], [program("NovaPDF"), program("Nova Cirrus")]);

  assert.deepEqual(installed, {});
});

test("finds a mac-only product whose bundle id is an installed app's bundle id", () => {
  const installed = detectInstalled(
    [novapdf, novapad],
    [macApp("NovaQuire", "0.3.0", "/Applications/NovaQuire.app", "io.novapdf.app")],
  );

  assert.deepEqual(installed, { novapdf: { version: "0.3.0", location: "/Applications/NovaQuire.app" } });
});

test("does not take an app with another bundle id or none for a mac-only product", () => {
  const apps = [
    macApp("NovaPDF", "0.3.0", "/Applications/NovaPDF.app", "io.novapdf.app.helper"),
    macApp("NovaPDF", "0.3.0", "/Applications/Other.app", ""),
  ];

  assert.deepEqual(detectInstalled([novapdf], apps), {});
});

test("keeps an installed product but drops a version that is not a plain version string", () => {
  const installed = detectInstalled([novapad], [program("NovaPad", "<b>1</b>")]);

  assert.deepEqual(installed, { novapad: { version: "", location: "" } });
});

test("skips malformed program entries from the shell", () => {
  const entries = [
    null,
    "NovaPad",
    [42, "1.0.0", "", ""],
    ["NovaPad"],
    ["NovaPad", "1.0.0", ""],
    ["NovaPad", "1.0.0", "", 7],
    program("nmtr", "1.0.6"),
  ];

  assert.deepEqual(detectInstalled([novapad, nmtr], entries), { nmtr: { version: "1.0.6", location: "" } });
});

test("finds nothing when the shell returns no program list", () => {
  assert.deepEqual(detectInstalled([novapad], undefined), {});
});

// NovaPDF ships as NovaQuire since novapdf 0.2.2 (novapizza/novapdf#21). Its
// installer keys the Uninstall entry by product name, so an updated install is
// listed as "NovaQuire" and an install not yet updated as "NovaPDF".
const novaquireListedAs = (productName) => ({
  slug: "novapdf",
  launch: { status: "known", windows: { appId: "io.novapdf.app", productName } },
});

test("finds NovaQuire installed under its new name while novasuite lists NovaPDF", () => {
  const installed = detectInstalled(
    [novaquireListedAs("NovaPDF")],
    [program("NovaQuire", "0.3.0", "C:\\Apps\\NovaQuire")],
  );

  assert.deepEqual(installed, { novapdf: { version: "0.3.0", location: "C:\\Apps\\NovaQuire" } });
});

test("finds an install still named NovaPDF once novasuite lists NovaQuire", () => {
  const installed = detectInstalled([novaquireListedAs("NovaQuire")], [program("NovaPDF", "0.2.1")]);

  assert.deepEqual(installed, { novapdf: { version: "0.2.1", location: "" } });
});

test("does not take NovaQuire's names for another product", () => {
  assert.deepEqual(detectInstalled([novapad, nmtr], [program("NovaQuire"), program("NovaPDF")]), {});
});

test("matches a product whose slug is also an object property name only by its own product name", () => {
  const odd = { slug: "constructor", launch: { status: "known", windows: { appId: "x.app", productName: "Odd" } } };

  assert.deepEqual(detectInstalled([odd], [program("Odd", "1.0.0")]), { constructor: { version: "1.0.0", location: "" } });
});

// NovaKey ships for Windows as a portable zip: the engine copies it to
// %LOCALAPPDATA%\Programs\NovaKey and writes no Uninstall entry, so the shell
// lists that folder itself, named after it, with NovaKey.exe's version (NOV-190).
const NOVAKEY_FOLDER = "C:\\Users\\ana\\AppData\\Local\\Programs\\NovaKey";

test("finds NovaKey on Windows from the portable folder the launcher installs it in", () => {
  const installed = detectInstalled(catalog.products, [program("NovaKey", "0.3.7", NOVAKEY_FOLDER)], "windows");

  assert.deepEqual(installed, { novakey: { version: "0.3.7", location: NOVAKEY_FOLDER } });
});

test("does not take a macOS app named NovaKey with another bundle id for NovaKey", () => {
  const apps = [
    macApp("NovaKey", "9.0.0", "/Applications/NovaKey.app", "com.example.novakey"),
    macApp("NovaKey", "9.0.0", "/Applications/Other.app", "com.novakey.inputmethod.helper"),
  ];

  assert.deepEqual(detectInstalled(catalog.products, apps, "mac"), {});
});

// On macOS the shell sends "" as the bundle id of an app without
// CFBundleIdentifier, so an empty id alone does not mean a Windows entry.
test("does not take a macOS app named NovaKey without a bundle id for NovaKey", () => {
  const apps = [
    macApp("NovaKey", "9.0.0", "/Applications/NovaKey.app", ""),
    macApp("NovaKey 1.0", "1.0", "/Users/ana/Applications/NovaKey 1.0.app", ""),
  ];

  assert.deepEqual(detectInstalled(catalog.products, apps, "mac"), {});
});

test("does not take NovaKey's portable folder for another product", () => {
  assert.deepEqual(detectInstalled([novapad, nmtr, novapdf], [program("NovaKey", "0.3.7", NOVAKEY_FOLDER)], "windows"), {});
});

// The same path the app takes: the bundled novasuite snapshot, detection, then the card.
function appsWithPrograms(programs, filter = "all", platform = null, versions = { novapdf: "0.3.0" }) {
  return renderView("apps", {
    snapshot: catalog,
    state: { filter, query: "" },
    versions,
    installed: detectInstalled(catalog.products, programs, platform),
    platform,
    themeChoice: "system",
  });
}

function card(html, slug) {
  const start = html.indexOf(`data-slug="${slug}"`);
  assert.notEqual(start, -1, `card ${slug} rendered`);
  return html.slice(start, html.indexOf("</article>", start));
}

test("shows the NovaQuire card as installed, with no Install button, for an existing install", () => {
  const html = card(appsWithPrograms([program("NovaQuire", "0.3.0", "C:\\Apps\\NovaQuire")]), "novapdf");

  assert.match(html, /NovaQuire/);
  assert.match(html, /class="status-pill installed">Installed<\/span><\/div><span class="card-version mono"[^>]*>v0\.3\.0</);
  assert.doesNotMatch(html, /Available/);
  assert.doesNotMatch(html, /data-action="open-page"/);
});

test("shows NovaFinder, NovaClipboard and NovaKey as installed on macOS from their bundle ids", () => {
  const html = appsWithPrograms(
    [
      macApp("NovaFinder", "1.2.0", "/Applications/NovaFinder.app", "com.novafinder.app"),
      macApp("NovaClipboard", "2.0.1", "/Users/ana/Applications/NovaClipboard.app", "io.haunc.NovaClipboard"),
      macApp("NovaKey", "0.3.7", "/Applications/NovaKey.app", "com.novakey.inputmethod"),
    ],
    "installed",
  );

  const slugs = [...html.matchAll(/<article class="app-card[^"]*" data-slug="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(slugs.sort(), ["novaclipboard", "novafinder", "novakey"]);
  assert.match(card(html, "novafinder"), /class="status-pill installed">Installed<\/span><\/div><span class="card-version mono"[^>]*>v1\.2\.0</);
});

test("shows NovaKey's card on Windows as installed, with Launch, once its portable install is found", () => {
  const before = card(appsWithPrograms([], "all", "windows", { novakey: "0.3.7" }), "novakey");
  assert.match(before, /data-action="install"/);

  const html = card(appsWithPrograms([program("NovaKey", "0.3.7", NOVAKEY_FOLDER)], "all", "windows", { novakey: "0.3.7" }), "novakey");

  assert.match(html, /class="status-pill installed">Installed<\/span><\/div><span class="card-version mono"[^>]*>v0\.3\.7</);
  assert.match(html, /data-action="launch" data-slug="novakey"/);
  assert.doesNotMatch(html, /data-action="install"/);
});

test("offers Update on NovaKey's Windows card when its portable install is older than the release", () => {
  const html = card(appsWithPrograms([program("NovaKey", "0.3.6", NOVAKEY_FOLDER)], "all", "windows", { novakey: "0.3.7" }), "novakey");

  assert.match(html, />Update</);
  assert.doesNotMatch(html, /data-action="launch"/);
});

test("keeps Launch off NovaClipboard's card on Windows, where it has no launch data", () => {
  const html = card(
    appsWithPrograms([macApp("NovaClipboard", "2.0.1", "/Applications/NovaClipboard.app", "io.haunc.NovaClipboard")], "all", "windows"),
    "novaclipboard",
  );

  assert.doesNotMatch(html, /data-action="launch"/);
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

// NOV-190: the whole macOS path after an appcast install, as main.js wires it:
// the installer, detection run on completion (onInstalled), then the card.
test("macOS: NovaKey's and NovaClipboard's cards go from Installing to Installed with Launch once the install completes", async () => {
  const apps = {
    novakey: macApp("NovaKey", "0.6.0", "/Applications/NovaKey.app", "com.novakey.inputmethod"),
    novaclipboard: macApp("NovaClipboard", "0.6.0", "/Users/ana/Applications/NovaClipboard.app", "io.haunc.NovaClipboard"),
  };
  for (const [slug, app] of Object.entries(apps)) {
    let programs = [];
    let installed = {};
    let finishInstall;
    const installer = createInstaller({
      invoke: (command) => (command === "install_product" ? new Promise((resolve) => (finishInstall = resolve)) : Promise.resolve()),
      listen: async () => () => {},
      onChange: () => {},
      onInstalled: async () => (installed = detectInstalled(catalog.products, programs, "mac")),
    });
    const cardNow = () =>
      card(
        renderView("apps", {
          snapshot: catalog,
          state: { filter: "all", query: "" },
          versions: { [slug]: "0.6.0" },
          installed,
          installs: installer.states(),
          platform: "mac",
          themeChoice: "system",
        }),
        slug,
      );

    installer.install(slug);
    await tick();
    assert.match(cardNow(), /Installing…/, slug);

    programs = [app]; // The engine has placed the .app; the shell now lists it.
    finishInstall();
    await tick();
    await tick();

    const html = cardNow();
    assert.match(html, /class="status-pill installed">Installed<\/span><\/div><span class="card-version mono"[^>]*>v0\.6\.0</, slug);
    assert.match(html, new RegExp(`data-action="launch" data-slug="${slug}"`), slug);
    assert.doesNotMatch(html, /data-action="install"|Installing/, slug);
  }
});

test("lists NovaQuire under the Installed filter for an existing install", () => {
  const html = appsWithPrograms([program("NovaQuire", "0.3.0")], "installed");

  assert.deepEqual([...html.matchAll(/<article class="app-card[^"]*" data-slug="([^"]+)"/g)].map((m) => m[1]), ["novapdf"]);
});

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
}

test("caches detected products for the next start", () => {
  const storage = memoryStorage();
  const installed = { novapad: { version: "1.6.18", location: "C:\\Apps\\NovaPad" } };

  saveInstalledCache(storage, installed);

  assert.deepEqual(loadInstalledCache(storage), installed);
});

test("drops cached entries with an unsafe slug or a bad version", () => {
  const storage = memoryStorage({
    "novalauncher.installed.v1": JSON.stringify({
      "../x": { version: "1.0.0", location: "" },
      novapad: { version: "<b>", location: "" },
      nmtr: { version: "1.0.6", location: 5 },
      lumia: "yes",
    }),
  });

  assert.deepEqual(loadInstalledCache(storage), {
    novapad: { version: "", location: "" },
    nmtr: { version: "1.0.6", location: "" },
  });
});

test("starts with nothing installed when the cache is corrupt", () => {
  assert.deepEqual(loadInstalledCache(memoryStorage({ "novalauncher.installed.v1": "{oops" })), {});
});
