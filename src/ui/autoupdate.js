// Auto-update setting (NOV-096). Off unless the user turns it on in Settings.
// When on, out-of-date installed apps are updated in the background with the
// same install engine (install.js) and version comparison as the Update button.
import { findUpdates } from "./view.js";

const AUTO_UPDATE_KEY = "novalauncher.autoUpdate";

export function readAutoUpdate(storage) {
  return storage.getItem(AUTO_UPDATE_KEY) === "on";
}

export function saveAutoUpdate(storage, on) {
  if (typeof on !== "boolean") throw new TypeError(`auto-update must be true or false, got: ${on}`);
  if (on) storage.setItem(AUTO_UPDATE_KEY, "on");
  else storage.removeItem(AUTO_UPDATE_KEY);
}

// When background updates may start: never before the startup check (installed
// apps and latest versions after first paint) has ended, and never before a
// lookup of installed apps has succeeded, so a stale cached list is not acted
// on. From then on, after every successful lookup and when the switch changes.
// start: runs startAutoUpdates with the current state.
export function createAutoUpdateTrigger(start) {
  let detected = false;
  let checked = false;
  const maybeStart = () => {
    if (detected && checked) start();
  };
  return {
    detectionEnded(ok) {
      if (!ok) return;
      detected = true;
      maybeStart();
    },
    checkEnded() {
      checked = true;
      maybeStart();
    },
    settingChanged: maybeStart,
  };
}

// Starts an update of each out-of-date app the engine has no state for: one
// that is running, just finished or failed is left alone, so a failure is not
// retried in a loop (the card's Retry button is there for that).
// install: the installer's install(slug, { update }). Returns the slugs started.
export function startAutoUpdates({ enabled, products, versions, installed, installs, install }) {
  if (!enabled) return [];
  const started = findUpdates(products, versions, installed).filter((slug) => !Object.hasOwn(installs, slug));
  for (const slug of started) install(slug, { update: true });
  return started;
}
