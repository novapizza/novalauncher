import { test } from "node:test";
import assert from "node:assert/strict";
import { applyThemeChoice, readThemeChoice } from "./theme.js";

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

test("stores and applies an explicit theme choice", () => {
  const storage = fakeStorage();
  const root = { dataset: {} };

  const resolved = applyThemeChoice("light", { storage, root, prefersDark: true });

  assert.equal(resolved, "light");
  assert.equal(root.dataset.theme, "light");
  assert.equal(storage.data["novalauncher.theme"], "light");
});

test("the system choice clears the stored theme and follows the OS", () => {
  const storage = fakeStorage({ "novalauncher.theme": "light" });
  const root = { dataset: {} };

  applyThemeChoice("system", { storage, root, prefersDark: true });

  assert.equal(root.dataset.theme, "dark");
  assert.equal("novalauncher.theme" in storage.data, false);
});

test("rejects an unknown theme choice without changing anything", () => {
  const storage = fakeStorage({ "novalauncher.theme": "dark" });
  const root = { dataset: { theme: "dark" } };

  assert.throws(() => applyThemeChoice("purple", { storage, root, prefersDark: false }), RangeError);
  assert.equal(root.dataset.theme, "dark");
  assert.equal(storage.data["novalauncher.theme"], "dark");
});

test("reads the stored choice, or system when it is missing or unknown", () => {
  assert.equal(readThemeChoice(fakeStorage({ "novalauncher.theme": "dark" })), "dark");
  assert.equal(readThemeChoice(fakeStorage({ "novalauncher.theme": "purple" })), "system");
  assert.equal(readThemeChoice(fakeStorage()), "system");
});
