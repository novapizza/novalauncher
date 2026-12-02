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
