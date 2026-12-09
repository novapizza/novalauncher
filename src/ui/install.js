// Installs a product with the shell's install engine (NOV-071, contract in
// src-tauri/src/install/mod.rs) and keeps each product's install state for the
// card: starting, downloading, paused, verifying, installing, done, cancelled
// or error, and pauses, resumes or cancels it (NOV-104). Nothing
// here runs before the user presses Install, so first paint is not touched.

const PROGRESS_EVENT = "install-progress";
const PROGRESS_STATES = new Set(["downloading", "paused", "verifying", "installing"]);
const MAX_SPEEDS = 12; // Samples kept for the speed graph.

const isPercent = (value) => Number.isInteger(value) && value >= 0 && value <= 100;
const isAmount = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const amount = (value) => (isAmount(value) ? value : null);

// Bytes done, total and speed of a downloading event (NOV-103), only when the
// engine sent a valid byte count, so an event without them keeps its shape.
function transfer(payload) {
  if (!isAmount(payload.downloadedBytes)) return {};
  return {
    downloadedBytes: payload.downloadedBytes,
    totalBytes: amount(payload.totalBytes),
    bytesPerSecond: amount(payload.bytesPerSecond),
  };
}

function errorMessage(error) {
  const text = String(error?.message ?? error ?? "").trim();
  return text || "Install failed.";
}

// NOV-205: the engine rejects with { kind, exitCode, message } when the
// installer ended with 0xC0000005, which security software probably caused.
const BLOCKED_BY_SECURITY = "blocked-by-security";
const EXIT_CODE = /^0x[0-9A-Fa-f]{8}$/;

// The error state of a failed install. Only a known kind with a well-formed
// exit code is kept, as the card puts the exit code in its text.
function failure(error) {
  const state = { state: "error", message: errorMessage(error) };
  if (error?.kind !== BLOCKED_BY_SECURITY || !EXIT_CODE.test(error.exitCode ?? "")) return state;
  return { ...state, kind: error.kind, exitCode: error.exitCode };
}

// invoke/listen: window.__TAURI__ core.invoke and event.listen.
// onChange: the states changed, redraw. onInstalled(slug): look for installed
// apps again; may return a promise that settles when that lookup is done.
export function createInstaller({ invoke, listen, onChange, onInstalled }) {
  const states = {};
  const running = new Set();
  const updates = new Set(); // Slugs whose last install was started as an update.
  const cancelled = new Set(); // Running installs the engine has cancelled or agreed to cancel.
  const speeds = {}; // Speeds of each running install, for the speed graph.
  let listening;

  function set(slug, state) {
    const withSpeeds = speeds[slug]?.length ? { ...state, speeds: [...speeds[slug]] } : state;
    states[slug] = updates.has(slug) ? { ...withSpeeds, update: true } : withSpeeds;
    onChange();
  }

  // The progress the install had when it paused, or will show when resumed.
  function holding(slug, state) {
    const { speeds: _speeds, update: _update, ...last } = states[slug] ?? {};
    const bytes = isAmount(last.downloadedBytes) ? { bytesPerSecond: null } : {};
    set(slug, { ...last, state, percent: last.percent ?? null, ...bytes });
  }

  // Only progress steps are taken from events; how an install ends comes from
  // the command itself, which settles after its last event.
  function onProgress({ payload } = {}) {
    if (typeof payload !== "object" || payload === null || !running.has(payload.productId)) return;
    const slug = payload.productId;
    if (payload.state === "cancelled") return cancelled.add(slug);
    if (!PROGRESS_STATES.has(payload.state)) return;
    if (payload.state === "paused") return holding(slug, "paused");
    const bytes = payload.state === "downloading" ? transfer(payload) : {};
    if (bytes.bytesPerSecond != null) speeds[slug] = [...(speeds[slug] ?? []), bytes.bytesPerSecond].slice(-MAX_SPEEDS);
    set(slug, { state: payload.state, percent: isPercent(payload.percent) ? payload.percent : null, ...bytes });
  }

  // pause_install, resume_install, cancel_install: reject with the engine's
  // message when it refuses, for the caller to show.
  function control(command, slug) {
    return invoke(command, { productId: slug }).catch((error) => {
      throw new Error(errorMessage(error));
    });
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
      delete speeds[slug];
      // A cancelled install is not a failure: the card offers its button again,
      // and auto-update leaves the app alone, as it has a state.
      if (cancelled.delete(slug)) return set(slug, { state: "cancelled" });
      return set(slug, failure(error));
    }
    running.delete(slug);
    delete speeds[slug];
    cancelled.delete(slug);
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
      cancelled.delete(slug);
      if (update) updates.add(slug);
      else updates.delete(slug);
      set(slug, { state: "starting", percent: null });
      run(slug);
    },
    // The engine acts at its next checkpoint: a pause shows once its "paused"
    // event arrives, a cancel once the install command ends.
    pause: (slug) => control("pause_install", slug),
    async resume(slug) {
      await control("resume_install", slug);
      if (running.has(slug) && states[slug]?.state === "paused") holding(slug, "downloading");
    },
    async cancel(slug) {
      await control("cancel_install", slug);
      if (running.has(slug)) cancelled.add(slug);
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
