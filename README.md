# novalauncher

Desktop launcher for the Nova Suite apps. A Tauri 2 shell with a plain HTML/JS
window (no UI framework), dark and light themes, and a product list that comes
from [novasuite](../novasuite) (read-only).

## Commands

| Command | What it does |
|---|---|
| `npm test` | All tests: `node --test` (UI, catalog, snapshot, measurement helpers), then `cargo test` (Rust shell) |
| `npm run sync` | Copies novasuite's product list into `src/ui/catalog.data.js`. Set `NOVASUITE_DIR` if novasuite is not a sibling folder |
| `npm run build` | Release build: `src-tauri/target/release/novalauncher(.exe)` |
| `npm run measure` | Measures startup time of the release build (see below) |

Requirements: a Node.js version that runs `.ts` files without flags (it imports
novasuite's `products.ts` directly; tested on 25.2.1), Rust 1.90 or newer, and
on Windows the WebView2 runtime.

## Measuring startup time

```sh
npm run build
npm run measure            # 10 runs
npm run measure -- --runs 20
```

The script starts the release build with `NOVALAUNCHER_MEASURE=1` and times
each run from spawning the process to the moment the app prints
`novalauncher:first-usable-window`. The app prints that line after the first
frame with the full catalog has been painted and its buttons work, then quits.
Runs never overlap.

Output (Windows 11, WebView2, 10 runs):

```
first run       978.8 ms   budget < 1000 ms   PASS
warm runs (n=9)   min 709.4 · p50 883.8 · p95 1025.1 · max 1025.1 ms   budget p95 < 200 ms   FAIL
```

- The budget is NOV-004's proposal (cold first paint under 1 s, warm open
  under 200 ms). The 200 ms warm target assumes a resident instance that is
  shown again, which this build does not have. Each run here is a new process.
- "first run" is only the coldest run of the batch. A real cold start needs a
  reboot first.
- The script exits with code 1 when a budget fails.

## How startup is kept short

Follows NOV-004 (recommendations 1, 2, 3, 8) and NOV-005:

- **Theme before paint.** `src/ui/boot.js` is a small blocking script in
  `<head>`. It sets `data-theme` from the saved choice, or from the OS theme,
  before the stylesheet paints anything.
- **First frame from local data only.** The novasuite product list is bundled
  at build time (`src/ui/catalog.data.js`), and the last known versions come
  from `localStorage`. Nothing on the path to the first frame touches the
  network.
- **Lazy refresh.** Latest versions are read from the novasuite release
  manifests after first paint, in idle time, and cached for the next start.
  A failed fetch keeps the cached value.
- **One window, one webview.** No UI framework, no web fonts, no background
  services, and no update check on start.

## Product data from novasuite

`npm run sync` imports novasuite `src/lib/products.ts` and keeps only what the
launcher shows (`src/catalog.js`, `src/snapshot.js`). A test checks that the
committed snapshot still matches novasuite.

Gaps reported by NOV-002, and how they are handled:

| Gap | Handling |
|---|---|
| G1/G2: no launch data or app ids in novasuite | Every app shows "No launch data". There is no Launch button, and the Installed filter explains why it is empty. **Install** opens the app's novasuite page (`https://novasuite.coding4pizza.com/<slug>`) in the browser. |
| G2b: install location | Not stored anywhere. It is left for when launch data exists. |
| G3: no icon files | The icon is drawn from novasuite's glyph and hue, without the blur filters. If either is missing or invalid, the first letter of the name is shown instead. |
| G4: no `/products` endpoint | A build-time copy is used (`npm run sync`). There is no runtime fetch of the list. |
| G5: version only available online | Versions are fetched from the release manifests after first paint. Until then the card shows "Available". Cirrus has no release, so it shows "In development". |

Safety rules from NOV-002: slugs must match `^[a-z0-9-]{1,40}$` (checked
again in Rust), only `https` manifests are used, manifest reads are capped at
1 MB, and versions must be plain version strings. All text is HTML-escaped.
The app never runs a command string from data.
