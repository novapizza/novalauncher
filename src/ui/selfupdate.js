// Launcher self-update (NOV-161): NovaLauncher's own updates, not the Nova
// apps' (that is autoupdate.js). The shell checks the feed; see
// src-tauri/src/selfupdate/mod.rs for the commands and the state payload.

// Asks the shell to check for a newer launcher. Called after first paint, in
// idle time, and never awaited there. Resolves with the state payload, or null
// outside the shell or when the call fails (logged): it never rejects, so an
// offline machine or an unreachable feed changes nothing on screen.
export async function checkLauncherUpdate({ invoke, log }) {
  try {
    return (await invoke("check_launcher_update")) ?? null;
  } catch (error) {
    log("novalauncher: launcher update check failed", error);
    return null;
  }
}

const STATE_EVENT = "launcher-update";
const STATES = new Set(["unconfigured", "idle", "checking", "upToDate", "available", "downloading", "ready", "installing", "error"]);

// The UI's copy of the self-update state (NOV-162). The shell's events are
// ordered, its command answers are not ordered with them, so while the events
// are listened to only they change the state. onChange: the state changed.
export function createLauncherUpdates({ invoke, listen, log, onChange }) {
  let current = null;
  let listening = false;
  const set = (payload) => {
    if (!STATES.has(payload?.state)) return;
    current = payload;
    onChange();
  };

  async function check() {
    const answer = await checkLauncherUpdate({ invoke, log });
    if (!listening) set(answer);
    return current;
  }

  return {
    state: () => current,
    // Called once, after first paint, and never awaited there.
    async start() {
      try {
        await listen(STATE_EVENT, (event) => set(event.payload));
        listening = true;
      } catch (error) {
        log("novalauncher: could not listen for launcher updates", error);
      }
      try {
        set(await invoke("launcher_update_state"));
      } catch (error) {
        log("novalauncher: could not read the launcher update state", error);
      }
      return check();
    },
    check,
    // Both reject with the shell's message; progress and the outcome come as events.
    download: async () => invoke("download_launcher_update"),
    install: async () => invoke("install_launcher_update"),
  };
}

// The top bar's short notice, only for a state that waits on the user or that
// the user started; none otherwise (a failed background check stays quiet).
export function launcherUpdateNotice(update) {
  switch (update?.state) {
    case "available":
      return `Update available v${update.version}`;
    case "downloading":
      return Number.isInteger(update.percent) ? `Downloading update ${update.percent}%` : "Downloading update…";
    case "ready":
      return "Restart to update";
    case "installing":
      return "Installing update…";
    default:
      return null;
  }
}
