// Installs a product with the shell's install engine (NOV-071, contract in
// src-tauri/src/install/mod.rs) and keeps each product's install state for the
// card: starting, downloading, verifying, installing, done or error. Nothing
// here runs before the user presses Install, so first paint is not touched.

const PROGRESS_EVENT = "install-progress";
const PROGRESS_STATES = new Set(["downloading", "verifying", "installing"]);

const isPercent = (value) => Number.isInteger(value) && value >= 0 && value <= 100;

function errorMessage(error) {
  const text = String(error?.message ?? error ?? "").trim();
  return text || "Install failed.";
}

// invoke/listen: window.__TAURI__ core.invoke and event.listen.
// onChange: the states changed, redraw. onInstalled(slug): look for installed
// apps again; may return a promise that settles when that lookup is done.
export function createInstaller({ invoke, listen, onChange, onInstalled }) {
  const states = {};
  const running = new Set();
  const updates = new Set(); // Slugs whose last install was started as an update.
  let listening;

  function set(slug, state) {
    states[slug] = updates.has(slug) ? { ...state, update: true } : state;
    onChange();
  }

  // Only progress steps are taken from events; how an install ends comes from
  // the command itself, which settles after its last event.
  function onProgress({ payload } = {}) {
    if (typeof payload !== "object" || payload === null || !running.has(payload.productId)) return;
    if (!PROGRESS_STATES.has(payload.state)) return;
    set(payload.productId, { state: payload.state, percent: isPercent(payload.percent) ? payload.percent : null });
  }

  function listenOnce() {
    listening ??= listen(PROGRESS_EVENT, onProgress).catch((error) =>
      console.error("novalauncher: cannot follow install progress", error),
    );
    return listening;
  }

  async function run(slug) {
    try {
      await listenOnce();
      await invoke("install_product", { productId: slug });
    } catch (error) {
      running.delete(slug);
      return set(slug, { state: "error", message: errorMessage(error) });
    }
    running.delete(slug);
    set(slug, { state: "done" });
    // Success shows only until detection has looked again; from then on the
    // card follows what detection finds, so a missing app offers Install.
    try {
      await onInstalled(slug);
    } catch (error) {
      console.error("novalauncher: installed app detection after an install failed", error);
    }
    if (states[slug]?.state !== "done") return; // A new install started meanwhile.
    delete states[slug];
    onChange();
  }

  return {
    // update: the app is installed and this installs a newer release over it;
    // its states then carry `update: true`. The engine run is the same.
    install(slug, { update = false } = {}) {
      if (running.has(slug)) return;
      running.add(slug);
      if (update) updates.add(slug);
      else updates.delete(slug);
      set(slug, { state: "starting", percent: null });
      run(slug);
    },
    states: () => ({ ...states }),
  };
}

// Wraps an async task so runs never overlap: asks made while it runs become
// one more run after it, so a late ask is never lost.
export function oneAtATime(task) {
  let current = null;
  let next = null;
  return function run() {
    if (!current) {
      current = (async () => task())().finally(() => (current = null));
      return current;
    }
    next ??= current.catch(() => {}).then(() => {
      next = null;
      return run();
    });
    return next;
  };
}
