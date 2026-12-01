// View Changelog on the Downloads & Updates page (NOV-104). Release notes are
// read with the engine's release_notes command (NOV-103, contract in
// src-tauri/src/install/mod.rs) only when a changelog is first opened, or
// when Home is shown (load), so nothing here runs at start or touches first paint.

const text = (value) => (typeof value === "string" ? value : null);

function errorMessage(error) {
  const message = String(error?.message ?? error ?? "").trim();
  return message || "The release notes could not be read.";
}

// invoke: window.__TAURI__ core.invoke. onChange: the states changed, redraw.
// states(): per slug { open, state: "loading" | "ready" | "error", version?,
// notes?, changelog?, message? }.
export function createChangelogs({ invoke, onChange }) {
  const states = {};

  function set(slug, state) {
    states[slug] = state;
    onChange();
  }

  async function read(slug, open = true) {
    set(slug, { open, state: "loading" });
    let entry;
    try {
      const answer = await invoke("release_notes", { productId: slug });
      entry = { state: "ready", version: text(answer?.version), notes: text(answer?.notes) };
      // The GitHub release text (NOV-109), when the engine could read it.
      const changelog = text(answer?.changelog);
      if (changelog) entry.changelog = changelog;
    } catch (error) {
      entry = { state: "error", message: errorMessage(error) };
    }
    set(slug, { open: states[slug].open, ...entry });
  }

  return {
    // Opens or closes a changelog. Notes already read are kept; a read that
    // failed is tried again when the changelog is opened again.
    toggle(slug) {
      const state = states[slug];
      if (state?.open) return set(slug, { ...state, open: false });
      if (state && state.state !== "error") return set(slug, { ...state, open: true });
      read(slug);
    },
    // Reads the release notes without opening the changelog (Home, NOV-113):
    // once, or again after a failed read.
    load(slug) {
      const state = states[slug];
      if (state && state.state !== "error") return;
      read(slug, Boolean(state?.open));
    },
    states: () => ({ ...states }),
  };
}
