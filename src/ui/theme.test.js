import { test } from "node:test";
import assert from "node:assert/strict";
import { applyThemeChoice, markThemeChoice, readThemeChoice } from "./theme.js";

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

// A sidebar theme button as main.js sees it: its choice and its attributes.
function fakeButton(choice) {
  const attributes = {};
  return {
    attributes,
    dataset: { themeChoice: choice },
    setAttribute: (name, value) => {
      attributes[name] = String(value);
    },
  };
}

test("NOV-159: the sidebar marks the active theme button pressed and the others not", () => {
  const buttons = ["system", "light", "dark"].map(fakeButton);

  markThemeChoice("dark", buttons);

  assert.deepEqual(
    buttons.map((b) => b.attributes["aria-pressed"]),
    ["false", "false", "true"],
  );
});

test("NOV-159: Match system is marked as its own choice, not as the theme it resolves to", () => {
  const buttons = ["system", "light", "dark"].map(fakeButton);
  markThemeChoice("light", buttons);

  markThemeChoice("system", buttons);

  assert.deepEqual(
    buttons.map((b) => b.attributes["aria-pressed"]),
    ["true", "false", "false"],
  );
});

test("NOV-159: marking an unknown theme choice is an error and leaves the buttons as they were", () => {
  const buttons = ["system", "light", "dark"].map(fakeButton);
  markThemeChoice("light", buttons);

  assert.throws(() => markThemeChoice("purple", buttons), RangeError);
  assert.deepEqual(
    buttons.map((b) => b.attributes["aria-pressed"]),
    ["false", "true", "false"],
  );
});

test("NOV-159: a sidebar choice is stored and applied like the Settings one, and both places then mark it", () => {
  for (const [choice, prefersDark, resolved] of [
    ["light", true, "light"],
    ["dark", false, "dark"],
    ["system", true, "dark"],
    ["system", false, "light"],
  ]) {
    const storage = fakeStorage({ "novalauncher.theme": choice === "light" ? "dark" : "light" });
    const root = { dataset: {} };
    const buttons = ["system", "light", "dark"].map(fakeButton);

    applyThemeChoice(choice, { storage, root, prefersDark });
    markThemeChoice(readThemeChoice(storage), buttons);

    assert.equal(root.dataset.theme, resolved, `${choice}: theme applied`);
    assert.equal(readThemeChoice(storage), choice, `${choice}: choice stored`);
    for (const b of buttons) {
      assert.equal(b.attributes["aria-pressed"], String(b.dataset.themeChoice === choice), `${choice}: ${b.dataset.themeChoice} marking`);
    }
  }
});
