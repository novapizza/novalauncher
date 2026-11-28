import { test } from "node:test";
import assert from "node:assert/strict";
import { detectInstalled, loadInstalledCache, saveInstalledCache } from "./installed.js";

const novapad = { slug: "novapad", launch: { status: "known", windows: { appId: "com.novapad.app", productName: "NovaPad" } } };
const nmtr = { slug: "nmtr", launch: { status: "known", windows: { appId: "com.nmtr.app", productName: "nmtr" } } };
const novapdf = { slug: "novapdf", launch: { status: "known", mac: { bundleId: "io.novapdf.app" } } };
const cirrus = { slug: "cirrus", launch: { status: "missing" } };

// [DisplayName, DisplayVersion, InstallLocation] of an Uninstall registry entry.
const program = (name, version = "", location = "") => [name, version, location];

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

test("keeps an installed product but drops a version that is not a plain version string", () => {
  const installed = detectInstalled([novapad], [program("NovaPad", "<b>1</b>")]);

  assert.deepEqual(installed, { novapad: { version: "", location: "" } });
});

test("skips malformed program entries from the shell", () => {
  const entries = [null, "NovaPad", [42, "1.0.0", ""], ["NovaPad"], program("nmtr", "1.0.6")];

  assert.deepEqual(detectInstalled([novapad, nmtr], entries), { nmtr: { version: "1.0.6", location: "" } });
});

test("finds nothing when the shell returns no program list", () => {
  assert.deepEqual(detectInstalled([novapad], undefined), {});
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
