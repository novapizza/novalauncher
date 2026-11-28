import { test } from "node:test";
import assert from "node:assert/strict";

// boot.js is a classic script that runs in <head> before first paint. It is
// loaded here against fake browser globals; each run gets its own URL so the
// module runs again.
let run = 0;
async function boot({ stored, storageFails = false, systemDark }) {
  const root = { dataset: {} };
  globalThis.document = { documentElement: root };
  globalThis.localStorage = {
    getItem(key) {
      if (storageFails) throw new Error("storage blocked");
      return key === "novalauncher.theme" ? (stored ?? null) : null;
    },
  };
  globalThis.matchMedia = (query) => ({ matches: query === "(prefers-color-scheme: dark)" && systemDark });
  try {
    await import(`./boot.js?run=${run++}`);
  } finally {
    delete globalThis.document;
    delete globalThis.localStorage;
    delete globalThis.matchMedia;
  }
  return root.dataset.theme;
}

test("applies the stored light theme before first paint", async () => {
  assert.equal(await boot({ stored: "light", systemDark: true }), "light");
});

test("applies the stored dark theme before first paint", async () => {
  assert.equal(await boot({ stored: "dark", systemDark: false }), "dark");
});

test("follows the system theme when nothing valid is stored", async () => {
  assert.equal(await boot({ stored: null, systemDark: true }), "dark");
  assert.equal(await boot({ stored: "purple", systemDark: false }), "light");
});

test("follows the system theme when storage cannot be read", async () => {
  assert.equal(await boot({ storageFails: true, systemDark: true }), "dark");
});
