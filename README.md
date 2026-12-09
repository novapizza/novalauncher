# novalauncher

Desktop launcher for the Nova Suite apps. A Tauri 2 shell with a plain HTML/JS
window (no UI framework), dark and light themes, and a product list that comes
from [novasuite](../novasuite) (read-only).

## Install and run

1. Install the requirements listed below (Node.js, Rust and, on Windows, the
   WebView2 runtime). There are no npm packages to install: the repository has
   no npm dependencies, so `npm install` is not needed.
2. From the repository root, start the demo:

   ```sh
   npm start
   ```

   The first start compiles the Rust shell in release mode (a few minutes) and
   then opens the window. Later starts reuse the build and open in about a
   second.

Closing the window hides it; the app keeps running with a tray icon. Starting
the app again (`npm start`, or the exe) shows the existing window in about
0.1 s instead of starting a second copy. To quit, right-click the tray icon
and choose **Quit**. A left click on the tray icon also shows the window.

The product list is already in the repository (`src/ui/catalog.data.js`), so
the demo runs without the novasuite checkout. The novasuite checkout is only
needed for `npm run sync` and for the test that compares the snapshot with
novasuite (that test is skipped when novasuite is not found).

## Commands

| Command | What it does |
|---|---|
| `npm start` | Builds the release app if needed (`cargo run --release`) and opens it |
| `npm test` | All tests: `node --test` (UI, catalog, snapshot, measurement helpers), then `cargo test` (Rust shell) |
| `npm run sync` | Copies novasuite's product list into `src/ui/catalog.data.js`. Set `NOVASUITE_DIR` if novasuite is not a sibling folder |
| `npm run build` | Release build: `src-tauri/target/release/novalauncher(.exe)` |
| `npm run build:windows` | Windows release build with `npm run build`, then prints the exe path (see below) |
| `npm run build:macos` | macOS release build with `npm run build`, then prints the binary path (see below) |
| `npm run measure` | Measures startup time of the release build (see below) |

Requirements: a Node.js version that runs `.ts` files without flags (it imports
novasuite's `products.ts` directly; tested on 25.2.1), Rust 1.90 or newer, and
on Windows the WebView2 runtime.

## Build scripts

`scripts/build-windows.mjs` and `scripts/build-macos.mjs` run the same
`npm run build` (a release `cargo build`), check that the artifact exists and
print its full path. Each exits with code 1 and a message when it runs on the
other OS, when the build fails or cannot start, or when no artifact is found.
The artifact is a plain executable, and it is not signed. `tauri.conf.json`
turns bundling on, but only the Tauri CLI bundles: plain `cargo` never makes
an installer or `.app` and needs no signing key. For the installer and the
`.app`, see "Installer and app bundle" under "Launcher self-update".

**Windows**

- Prerequisites: Node.js and Rust as listed above, the Microsoft C++ Build
  Tools that Rust's MSVC toolchain needs, and the WebView2 runtime to run the
  app.
- Command, from the repository root:

  ```sh
  npm run build:windows
  ```

- Artifact: `src-tauri\target\release\novalauncher.exe`. The script prints
  `Built the Windows app: <full path>`.

**macOS** (not yet run on a Mac)

- Prerequisites: Node.js and Rust as listed above, and the Xcode Command Line
  Tools (`xcode-select --install`).
- Command, from the repository root:

  ```sh
  npm run build:macos
  ```

- Artifact: `src-tauri/target/release/novalauncher`. The script prints
  `Built the macOS app: <full path>`.

## App icon

The app icon and the sidebar brand mark are novasuite's icon
(`public/favicon.svg` in novasuite, copied to `src/ui/novasuite-icon.svg`;
a test checks the copy still matches). The desktop icons in `src-tauri/icons`
(`32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.ico`, `icon.icns`) were
generated from it with `cargo tauri icon` (tauri-cli 2.12.6); only that
desktop set is kept and listed in `bundle.icon`.

## Button icons

The buttons and the sidebar show icons from a small inline SVG set,
`src/ui/icons.js` (NOV-135). They follow novasuite's lucide icons: a 24px
grid, a 1.6 stroke with round caps and joins, no fill, and the button's own
text colour, so they follow the dark and light theme. They are 18px in
buttons (as in the Stitch design) and 20px in the sidebar. The markup is
part of the page itself (the sidebar's copy is in `index.html`, and a test
checks it matches the set), so nothing is fetched and the icons are in the
first frame. Buttons that only report a state (Installing…, Updating…,
Queued, Updating All…, Coming soon) have no icon.

## Theme switch in the sidebar

Three icon buttons at the bottom of the sidebar, just above Settings, switch
the theme (NOV-159): a monitor for **Match system**, a sun for **Light** and a
moon for **Dark**. They set the same choice as the Theme card in Settings
(`src/ui/theme.js`, stored as `novalauncher.theme`), and the active one is
highlighted like the current sidebar page, Match system included. Switching in
either place updates the other. Each button has a name for screen readers and
a tooltip on hover and on keyboard focus, and is reached with Tab. In the
narrow icon rail (under 1100px wide) the three buttons stack in a column.

## Window background

Each theme has a background of its own behind the content area (NOV-136),
taken from the hero of the novasuite home page. The colours come from the
Stitch design systems.

- **Dark:** novasuite's night sky. A violet glow (`#2b1f50`) fades through
  obsidian (`#120f1c`) into the deep void (`#07060b`). Over it lie a faint
  lavender and cyan milky-way band and two tiles of dim stars.
- **Light:** novasuite's daylight paper. Its 26px dot grid and warm amber glow
  sit on the Stitch alabaster canvas (`#f8f8fa`), with a faint glow in the
  Stitch violet.

Both are CSS gradients in `--bg-art` in `src/ui/app.css`: no image and nothing
to fetch, so they are painted with the first frame. The sidebar, cards and
chips stay solid. Text drawn straight on the background (`--text`, `--muted`,
`--accent`, and the icons that take these colours) keeps at least 4.5:1
contrast at every point, stars and dots included. `app-css.test.js` checks
this.

## Measuring startup time

```sh
npm run build
npm run measure            # 10 runs
npm run measure -- --runs 20
```

Quit any running novalauncher first (tray icon > Quit): a start while it runs
only shows the open window, and the script stops with an error.

The script starts the release build with `NOVALAUNCHER_MEASURE=1`. With that
set, the app prints `novalauncher:first-usable-window` each time a frame with
the full catalog has been painted and its buttons work, then hides its window
as closing it would.

- **first run:** from spawning the process to the first marker (a new
  process, so WebView2 has to start).
- **warm runs:** the exe is started again; the time runs from that spawn
  until the already running app has shown its window and painted it. The
  second process hands over and exits. Runs never overlap.

At the end the script ends the resident app.

Output (Windows 11, WebView2, 20 runs, NOV-007 with the resident window):

```
first run       2070.8 ms   budget < 1000 ms   FAIL
warm runs (n=19)   min 90.0 · p50 105.3 · p95 175.5 · max 175.5 ms   budget p95 < 200 ms   PASS
```

| | first run (new process) | warm open p50 | warm open p95 |
|---|---|---|---|
| Before (each start a new process) | 616–1113 ms | 844–1151 ms | 986–9139 ms |
| After (window shown again), 3 batches of 20 | 2070–3194 ms | 105–122 ms | 176–225 ms |
| After, 6 single cold runs (`--runs 1`) | 714–1061 ms | – | – |

Results vary a lot between batches on the same machine. Compare p50 values
over several batches, not single runs. The first run swings between about
0.7 s and 3.2 s here (the 3.2 s run came right after a rebuild); the code
before the first marker is the same as in the before build apart from
registering the single-instance plugin and creating the tray icon.

Where the time of a new process goes (measured once with temporary
timestamps in `main.rs`, not committed): about 600–800 ms from process start
until Tauri's `setup` hook, which is most likely WebView2 starting (not
broken down further); then about 140 ms for the page load; then about 10 ms
until the first usable frame. This is why the warm open reuses the running
app instead of starting a new one. Two tries that did not help and were not
kept: `modulepreload` links for the JS modules, and a hidden window that is
shown after first paint.

- The budget is NOV-004's proposal (cold first paint under 1 s, warm open
  under 200 ms).
- "first run" is not a true cold start; that needs a reboot first.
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
  A failed fetch keeps the cached value. As the launcher keeps running in the
  tray, they are read again when the window gets focus or becomes visible,
  at most once every 15 minutes, so an installed app shows Update for a
  release published meanwhile. A failure of such a later read is only logged.
- **One window, one webview.** No UI framework, no web fonts, no background
  services, and no update check before first paint. Auto-update (off by
  default, see "Auto-update") only starts after the first lookup of installed
  apps has finished. The launcher's own update check (see "Launcher
  self-update") starts in idle time after first paint and is never waited for.
- **Warm open (NOV-004 rec. 4, option A).** Closing hides the window and the
  app stays resident. A second start is handed to the running app by
  `tauri-plugin-single-instance`, which shows the existing window, so WebView2
  does not start again. The tray icon is how to quit.

## Product data from novasuite

`npm run sync` imports novasuite `src/lib/products.ts` and keeps only what the
launcher shows (`src/catalog.js`, `src/snapshot.js`). novasuite also lists
Nova Launcher itself (`novalauncher`); the snapshot leaves it out, so the
launcher never shows a card for itself. A test checks that the committed
snapshot still matches novasuite.

Gaps reported by NOV-002, and how they are handled:

| Gap | Handling |
|---|---|
| G1/G2: no launch data or app ids in novasuite | novasuite now has launch ids (`launch` in `products.ts`); the snapshot keeps the macOS bundle id and the Windows `appId` and `productName`. An app without any shows "No launch data". **Install** installs the app in place (see "Installing apps" below); an installed app gets **Launch** or **Update** (see "Launching and updating apps"). |
| G2b: install location | Found per machine, see "Installed apps" below. |
| G3: no icon files | The icon is drawn from novasuite's glyph and hue, without the blur filters. If either is missing or invalid, the first letter of the name is shown instead. |
| G4: no `/products` endpoint | A build-time copy is used (`npm run sync`). There is no runtime fetch of the list. |
| G5: version only available online | Versions are fetched from the release manifests after first paint. Until then the card shows "Available". Cirrus has no release, so it shows "In development". |

Safety rules from NOV-002: slugs must match `^[a-z0-9-]{1,40}$` (checked
again in Rust), only `https` manifests are used, manifest reads are capped at
1 MB, and versions must be plain version strings. All text is HTML-escaped.
The app never runs a command string from data.

## Installing apps

**Install** on a card installs the app silently, with no installer window
and no questions. The launcher reads the app's release manifest, downloads
the installer for this OS and checks it before it runs anything. The engine
is in `src-tauri/src/install/` (NOV-071).

- **Checks.** The download must match the sha512 or sha256 hash in the
  release manifest. On Windows, the installer (or the `.exe` inside a zip)
  must also carry a trusted Authenticode signature whose signer is exactly
  one of the app's accepted publisher names (case included). On macOS, the
  app must pass `codesign` (with a requirement that its certificate chains
  to Apple and belongs to the expected Team ID), Gatekeeper (`spctl`)
  and have the expected Team ID and bundle id.
- **Sparkle appcasts (NovaKey and NovaClipboard on macOS).** These apps
  publish only a Sparkle `appcast.xml`, which has no sha256 or sha512. The
  launcher reads its newest item (by `sparkle:shortVersionString`) and takes
  the download URL, `length` and version from it. The download must have
  exactly that length and match the item's `sparkle:edSignature`, an
  Ed25519 signature checked against a pinned copy of the Sparkle public key
  both apps carry in their `Info.plist` (`SUPublicEDKey`). A missing or bad
  signature stops the install and deletes the download. The app that is
  installed must also be the version the appcast lists, and an appcast
  version older than the copy of the app already installed (found by bundle
  id in `/Applications` or `~/Applications`) is refused before anything is
  downloaded.
- **Where apps go on Windows.** `.exe` (NSIS) installers run with `/S` and
  `.msi` installers with `msiexec /qn`; each installer puts the app in its
  own default folder. An app shipped as a zip (NovaKey) is copied to
  `%LOCALAPPDATA%\Programs\<app>`.
- **Where apps go on macOS.** The `.app` from a `.dmg` or `.zip` is copied to
  `/Applications`, or to `~/Applications` when `/Applications` cannot be
  written. `~/Applications` is only used when `HOME` is an absolute path,
  the same rule installed-app detection follows, so a finished install is
  always in a folder the launcher reads. `.pkg` releases are not installed
  (they need admin rights).
- **Quarantine on macOS.** The launcher does not set the
  `com.apple.quarantine` attribute on its downloads or on the installed app.
  Reason: before the app is moved into place, the launcher already runs the
  checks Gatekeeper would run on first launch, on the exact bundle that is
  installed: `codesign --verify --deep --strict` with a Team ID
  requirement (`-R`), the expected Team ID and
  bundle id, and `spctl --assess --type execute` (Gatekeeper's notarization
  policy). It refuses the install if any of them fails. Quarantine would
  only add a "downloaded from the Internet" dialog for an app the launcher
  has already verified. XProtect and macOS's own launch-time checks of
  notarized apps still run. The code is `place_app` in
  `src-tauri/src/install/mod.rs`.
- **On the card.** While it runs, the card shows a progress bar
  (downloading with a percent when the server gives a size, otherwise a
  moving bar, and the MB done once the engine reports them; then verifying,
  then installing; "Paused" while paused from the Downloads & Updates page)
  and the button is disabled,
  so the same app cannot be installed twice at once. On success, the
  launcher looks for installed apps again, and the card shows **Installed**
  with its version and a **Launch** button instead of Install. From then on
  the card follows what that lookup finds: an app it cannot find gets its
  Install button back.
- **On failure.** Nothing is installed: a download that fails a check is
  deleted, and the temp folder is removed in every case. The card shows
  **Install failed** with a short message (the full text is in its tooltip)
  and a **Retry** button. On macOS a failed signature check is reported
  while the card says "Installing", as it runs on the copy about to be
  moved into place.
- **Installer blocked by Windows security (exit code 0xC0000005).** When the
  Windows installer ends with 0xC0000005 (an access violation), the card
  says that Windows security software (SmartScreen or Defender antimalware,
  on file reputation) probably blocked it, and shows the exit code (NOV-205).
  The launcher cannot be sure, so the card does not claim it. To go on,
  open Windows Security > Virus & threat protection > Protection history,
  find the blocked installer and allow it, then press **Retry**. Or download
  the installer from the app's release page and run it yourself. Every
  other exit code keeps the engine's message; the hash, signature and
  publisher checks are the same in both cases.

### Pinned signers and current gaps

The accepted Windows Authenticode publishers and the macOS Team ID of each
app are compiled into `PRODUCTS` in `src-tauri/src/install/mod.rs`. They are
never guessed. The build configs of the Nova apps read them from CI secrets
(`AZURE_PUBLISHER_NAME`, `APPLE_TEAM_ID`), and novasuite does not list them,
so the values pinned are the ones a file on the development machine shows
(NOV-076, NOV-079), the CI secret values the owner supplied (NOV-082) and
the signer of a real Lumia update (NOV-098):

| App | Accepted Windows publishers | Read from |
|---|---|---|
| Lumia | `Creativeforce.io, Inc.` or `CreativeForce inc` | leaf certificate of the Lumia v3.0.2 update (`Creativeforce.io, Inc.`) and of `lumia/release/Lumia Setup 1.1.4.exe` (`CreativeForce inc`) |
| NovaKey | `Creativeforce.io, Inc.` | leaf certificate of `novakey/build/NovaKey.exe` (the file its release zips) |
| NovaPad | `Creativeforce.io, Inc.` or `CreativeForce inc` | `publisherName: CN=CreativeForce inc` in `notepadandmore/dist/win-unpacked/resources/app-update.yml`, which electron-builder copies from `AZURE_PUBLISHER_NAME`; plus the newer name of the same Azure certificate (see below) |
| nmtr, NovaProxy, NovaQuire | `Creativeforce.io, Inc.` or `CreativeForce inc` | the `AZURE_PUBLISHER_NAME` secret (`CN=CreativeForce Inc`), written the way the certificate spells it, plus its newer name (see below) |
| NovaGitX | `Creativeforce.io, Inc.` or `CreativeForce inc` | the same secret: its Windows build signs through electron-builder `azureSignOptions` since novapizza/novagitx#19 (`electron-builder.cjs:96-102`); `CSC_LINK` is for its macOS job only |

Each value is a common name of the signing certificate, which is what
Windows shows as the signer. The check accepts the signer only if it equals
one of the app's listed names exactly: case included, no part of a name,
no prefix, and without the `CN=` that the secret starts with. Any other
signer aborts the install and deletes the download, as before. The
certificate on Lumia's signed 1.1.4 build reads `CreativeForce inc`
(lower-case "inc"), and NovaPad's recorded secret agrees. The Lumia v3.0.2
update is signed as `Creativeforce.io, Inc.` and was refused while only the
first name was pinned, so every app signed through the Azure account now
accepts both names. nmtr signs
through electron-builder's Azure Trusted Signing, as Lumia and NovaPad do.
NovaProxy and NovaQuire sign through the same Azure account and
certificate profile secrets. Lumia's 1.1.4 build and NovaKey use two
different certificates; NovaKey keeps its single name. For NovaPad no signed
build was found (the `NovaPad.exe` next to that `app-update.yml` is
unsigned). `CreativeForce inc` is the name NovaPad's own updater checks its
releases against.

Every macOS app is pinned to the Team ID `Y5K3N5Y6PY`: the `APPLE_TEAM_ID`
secret that all their release workflows sign and notarize with. NovaKey and
NovaClipboard are also pinned to their shared Sparkle public key
`GvwA2ib22SwaKO/Eghp7J0EBf9qLNF1Zh6gZyksxUqo=` (`SUPublicEDKey` in both
apps' `Info.plist`; only the public half is in the launcher).

So today Install can run on:

| OS | Apps |
|---|---|
| Windows | Lumia, NovaKey, NovaPad, NovaGitX, nmtr, NovaProxy, NovaQuire |
| macOS | NovaPad, Lumia, NovaFinder, NovaGitX, nmtr, NovaProxy, NovaQuire, NovaClipboard, NovaKey |

An app whose publisher, Team ID or Sparkle key is not pinned stops at once
with a "cannot install, missing data" error, before anything is downloaded.

## Installed apps

On Windows the launcher reads the programs listed under the Uninstall registry
keys (per user, machine-wide and 32-bit machine-wide). An app counts as
installed when an entry's display name is its novasuite `productName`, alone
or followed by a version (`NovaPad` or `NovaPad 1.6.18`). Its card then shows
**Installed** with the version the installer recorded (the install folder is
in the pill's tooltip), offers **Launch** or **Update** instead of Install
(see "Launching and updating apps"), and is listed under the **Installed**
filter.

Portable apps: NovaKey ships for Windows as a zip with a single program and
no installer. The launcher copies it to `%LOCALAPPDATA%\Programs\NovaKey`,
and nothing writes an Uninstall entry for it, so the launcher also looks in
that folder: when `NovaKey.exe` is there, NovaKey counts as installed, with
the product version in the exe's version resource (the version NovaKey's
own updater compares) and that folder as its location. A copy of NovaKey
kept anywhere else is not found. This folder match applies only on Windows;
on macOS NovaKey still counts as installed only by its bundle id.

Renamed apps: NovaQuire (slug `novapdf`) shipped as NovaPDF until novapdf
0.2.2, and its installer lists it under its current product name. novasuite
still gives `NovaPDF` as its Windows product name, so the launcher also
accepts both `NovaPDF` and `NovaQuire` for that app (`WINDOWS_PRODUCT_NAMES`
in `src/ui/installed.js`).

On macOS the launcher lists the `.app` bundles at the top level of
`/Applications` and `~/Applications` (the second only when `HOME` is an
absolute path) and reads each one's `Contents/Info.plist`. It only reads
folder listings and these files; it runs nothing. An app counts as installed
when its `CFBundleIdentifier` is the novasuite macOS `bundleId` of a product
(for example `com.novafinder.app` for NovaFinder), or when its
`CFBundleName` matches the Windows `productName` the same way as on Windows.
The card then shows **Installed** with the app's
`CFBundleShortVersionString`, and the path of the `.app` in the pill's
tooltip.

Remaining gaps on macOS:

- Only the top level of the two folders is read. An app kept in a subfolder
  (such as `/Applications/Utilities`) or anywhere else is not found.
- The bundle id must equal novasuite's `bundleId` exactly. A build with
  another id, such as NovaClipboard's debug build
  (`io.haunc.NovaClipboard.debug`), is not counted.
- An app is skipped when its `Info.plist` is missing, is not a valid plist,
  is larger than 1 MB, or has no `CFBundleName`.
- Detection does not check the app's signature: any app with a matching
  bundle id or name counts as installed. Signatures are only checked when
  the launcher installs an app.

Linux detection is not built; there no app shows as installed.

## Launching and updating apps

An installed app's card compares the installed version with the latest
version read from the release manifest (NOV-081):

| State | Status pill | Button |
|---|---|---|
| Installed, up to date | **Installed · v1.6.18** (green) | **Launch** (filled, accent colour) |
| Installed, the manifest has a newer version | **Update · v1.7.0** (amber; the installed version and folder are in the tooltip) | **Update** (filled, amber) |
| Not installed | **Available · v1.7.0** | **Install** (unchanged) |

- **Version comparison** (`isNewerVersion` in `src/ui/version.js`): numeric
  parts are compared as numbers (`1.10.0` is newer than `1.9.0`), missing
  parts count as 0 (Windows often records `1.6.18.0` for `1.6.18`), a
  leading `v` and build metadata (`+…`) are ignored, and a release is newer
  than its pre-releases (`2.0.0` > `2.0.0-beta.2` > `2.0.0-beta.1`, semver
  rules). When either version is unknown or not a plain version (no
  installed version recorded, the manifest not read yet or not readable,
  `2.x`), no update is offered and the card shows **Launch**.
- **Update** runs the same install engine as Install (`install_product`): it
  downloads the latest release, checks its hash and signature, and installs
  it over the installed app. The card shows the same progress bar
  ("Updating…"), then **Updated**, or **Update failed** with the message and
  a **Retry** button. As after an install, the card then follows what the
  next lookup of installed apps finds. An app the engine cannot install (see
  "Pinned signers and current gaps") fails the same way, before anything is
  downloaded.
- **An old failure does not stick.** On an installed app's card, a failed
  install or update is shown only while it still applies: an update failed
  and the app is still out of date. Once a lookup finds the app installed and
  up to date (the installer placed it anyway, or it was updated outside the
  launcher), the card shows **Launch**; a failed first install of an app now
  found out of date shows **Update**.
- **Launch** asks the shell to open the app (`launch_product`, in
  `src-tauri/src/launch/mod.rs`). The webview only sends the slug; the ids are
  compiled in and kept in step with the novasuite snapshot by a test.
  - Windows: `explorer.exe shell:AppsFolder\<appId>`, with novasuite's
    `launch.windows.appId`, the AppUserModelID the app's installer gives its
    Start menu shortcut. Explorer's exit code does not say whether the app
    opened, so if no shortcut has that id Explorer shows its own error.
  - macOS: `open -b <bundleId>`. If no app has that bundle id, `open` fails
    and the launcher shows its message.
  - A failure to start shows a short message at the bottom of the window.
- **No launch data.** The card offers Launch only when novasuite has a
  launch id for this computer's OS (the Windows `appId` or the macOS
  `bundleId`). An installed app without one gets no Launch button (Update is
  still offered when it is out of date). On Windows that is NovaFinder and
  NovaClipboard (macOS only); the shell also refuses them with "novasuite
  has no Windows app id". On Linux, or an OS the launcher does not
  recognise, no card shows Launch.
- **NovaKey on Windows** has no app id either, but the launcher knows where
  it put it: Launch starts `%LOCALAPPDATA%\Programs\NovaKey\NovaKey.exe`
  directly (from that folder, with no arguments). The path is built in the
  shell from the compiled install table; the webview only sends the slug.
  If the exe is missing, the launcher shows "could not start" with its path.
- **Unconfirmed on Windows: NovaProxy and NovaQuire.** Their cards show
  Launch on Windows like the other apps with launch data. The ids they use,
  `dev.novaproxy.app` and `io.novapdf.app` (NovaQuire's slug is still
  `novapdf`), come from the novasuite catalog and have not been run against
  a real install. electron-builder documents `appId` as the AppUserModelID of
  its NSIS installs (NovaPad, Lumia, NovaGitX, nmtr); these two are Tauri
  installs, for which that is not documented. If the Start menu shortcut has
  another id, Explorer shows its own error and the launcher cannot tell. To
  check on a machine with the app installed, run in PowerShell
  `Get-StartApps | Where-Object { $_.Name -match 'NovaProxy|NovaQuire|NovaPDF' }`:
  the `AppID` column must equal those ids.
- **Not yet run against a real install** on either OS.
- The lookup of installed apps still runs after first paint: the first
  frame uses the cached lookup and cached versions, and the cards switch
  between Launch and Update when either changes.

The lookup never delays the first frame: the result of the last lookup is
cached in `localStorage` and painted first; the registry (or, on macOS, the
two Applications folders) is read after first paint, on a background
thread, and again each time the window gets focus or becomes visible. The
cards are redrawn only when the result changes.

NovaKey on Windows: novasuite only has its macOS bundle id, so the launcher
finds it through the folder it installs it in (see "Portable apps" under
"Installed apps") rather than through the registry (NOV-190). Before that,
its card went back to Install right after a finished install.

## Home page

The **Home** item in the sidebar follows the Stitch design
`nova_suite_launcher_home` (NOV-113):

- **Hero.** "Explore the apps" opens All Apps; **Star on GitHub** opens
  `https://github.com/novapizza` in the browser (the `open_github` command,
  which takes no input). The figures are the number of apps, how many are
  ready to download, and "100% open source".
- **What's New.** The two products the design names, NovaFinder and
  NovaProxy, with their badge (NovaFinder's "Beta"), their latest version
  once the release manifests have been read, and their catalog description.
  This pair is kept only when both have a release for this computer's OS
  (macOS). Otherwise (on Windows, NovaFinder is macOS-only) it shows the two
  products with the newest release for this OS, by the release date in their
  manifests. Until those dates are read, the design's products that have a
  release for this OS come first, then catalog order; so on Windows it shows
  NovaProxy and nmtr at first, and may change once the manifests are read.
  A product without a release for this OS is never shown.
- **Quick Launch.** The installed apps (from the same lookup as the cards)
  that this OS can launch, each with its installed version and a
  **Launch** button that does what the card's Launch button does. While the
  first lookup after start runs and nothing is cached, it says "Looking for
  installed apps…"; when nothing is found, it says so and offers **Browse
  all apps**. The lookup runs after first paint, and the row fills when it
  ends.
- **Recently Updated & News > Latest Release Notes.** The release notes of
  three products, with the release date when the manifest gives one: the
  design's NovaProxy, NovaFinder and nmtr when all three have a release for
  this OS, otherwise the three with the newest release for this OS (picked
  as for What's New).
  They come from the same `release_notes` lookup as **View Changelog** on the
  Downloads & Updates page, so they look and fall back the same way: the
  GitHub release text when the engine could read it (made safe the same
  way), else the release link or the manifest's own notes. When the notes
  cannot be read at all (for example offline), the note says why and offers
  a button that opens the product's novasuite page. Home is drawn first,
  with "Loading release notes…"; the notes are read only after that, each
  time Home is shown (or the release dates arrive while it is shown) until
  they have been read once (a failed read is tried again). Notes read here
  are kept for View Changelog, and the other way round.
- **Nova Cirrus.** A "Coming Soon" card with the catalog's text and status
  ("In development"). **Notify Me** opens the Nova Cirrus page on
  novasuite: the launcher has no way to sign anyone up for a notification.

The new parts take their colours from the theme variables only, so they
follow the dark and light theme.

## News & Changelog page

The **News & Changelog** item in the sidebar follows the Stitch design
`nova_suite_launcher_news_changelog` (NOV-116). Its content comes from the
GitHub releases of the apps' repositories in the
[novapizza](https://github.com/novapizza) organisation:

- **Which repos.** Each released app's `repo` from novasuite's product list
  (kept in the catalog by `npm run sync`). Nova Cirrus is not released, so its
  repo is not read. Other repos of the organisation are not shown.
- **How they are read.** The engine's `github_releases` command asks the
  GitHub API for the latest 10 releases of `novapizza/<repo>`, with the same
  call as View Changelog (no token, 8-second limit, 1 MB cap). Only plain repo
  names (`[A-Za-z0-9._-]`, up to 100 characters, not starting with `.`) are
  asked for, checked in the catalog and again in the engine.
- **No delay to first paint.** Nothing is read at start. The page is drawn
  first, each repo saying "Loading releases…"; the releases are read after
  that, once per run, and a failed read is tried again the next time the
  page is shown.
- **Release cards.** One card per app, with the app whose latest release is
  newest first. The card shows the app's icon and name once, then every
  release read (up to 10), newest first: the release tag, "Released … ago"
  and the release text, shown the same safe way as View Changelog (headings,
  bullets, bold and inline code; everything else, HTML included, as text;
  links show their text only). The release text is shown in full, without a
  scroll box of its own; the page is the only thing that scrolls.
- **When a read fails** (rate limit, timeout, a private or missing repo), the
  card says why and shows the repo's release link
  (`https://github.com/novapizza/<repo>/releases`) as text; the launcher opens
  no GitHub links. A repo with no releases says so and shows the same link.
- **Roadmap.** Each coming-soon app (Nova Cirrus) gets a card with the
  catalog's text; **Notify Me** opens its novasuite page, as on Home.
- **Tabs.** All News, Releases and Roadmap. The design's Open Source tab and
  "% OSS" figure are left out: no data source says which repos are open
  source.
- **Sidebar.** Release Velocity counts the releases read that were published
  in the last 30 days; Suite Snapshot counts the apps and the released apps.

The page takes its colours from the theme variables only, so it follows the
dark and light theme. Unauthenticated GitHub requests are limited to 60 an
hour per IP address; one visit asks for each released app's repo once.

## Downloads & Updates page

The **Downloads & Updates** item in the sidebar (NOV-095) shows, from the
same catalog, installed-app lookup and install engine as the cards:

- **Summary.** How many updates are available (also shown as a badge on the
  sidebar item and on the app icon, see "Update badge on the app icon"), how many installs or updates are running, and when the last
  check finished ("Last check failed" when detection or a manifest read
  failed). Until the first lookup of installed apps and latest
  versions after start has ended, it says "Checking for updates…" and shows
  the cached state. The **Auto-update apps in background** switch is the
  same setting as in Settings (see "Auto-update"). **Update All** starts an
  update of every out-of-date app that is not already updating; once every
  update is queued or running and none is left to start, it shows
  **Updating All…** and cannot be pressed.
- **Active Downloads.** Each install or update that is running, with the
  same progress bar and steps as its card (NOV-104 adds the rest of the
  design, from the install engine's progress events and commands of
  NOV-103):
  - the percent with the MB done and the total ("Downloading 68% · 14.2 MB
    / 21.0 MB"; only the MB done when the server sends no size), and the
    time left ("~2s remaining", in minutes or hours when longer), worked out
    from the bytes left and the speed over the last second. No time left is
    shown while the speed or size is unknown;
  - **Bandwidth** in the section head always shows a measured figure or a
    clear reason (NOV-145):
    - during a download, the speeds of all running downloads added up, from
      the install engine ("Bandwidth: 4.8 MB/s", NOV-108);
    - otherwise (nothing downloading, every download paused, or the first
      second of a download), the result of a connection speed test against
      Cloudflare ("Bandwidth: 52.3 MB/s (speed test)"). The test downloads
      from `speed.cloudflare.com/__down` in the webview for up to 5 seconds
      (25 MB at most, 15-second timeout) and sends no results back. It
      starts after first paint, never blocks it, and its result is kept for
      10 minutes. It is checked again when Downloads & Updates is opened and
      every minute while that page is shown; only once the 10 minutes have
      passed does a check test again. Tests never overlap, none starts while
      an install or update runs or is paused, and a download that starts
      cancels a running test;
    - "Bandwidth: Testing…" until the first test ends, or "Bandwidth: Waiting
      for downloads" while an install or update keeps the first test from
      running; it runs as soon as no install or update is active;
    - when a test fails: "Bandwidth: Offline" when the system is offline,
      "Bandwidth: Unavailable" when Cloudflare cannot be reached, answers with
      an error or times out, or the last good figure as "(speed test,
      stale)" when there is one. A failed test is tried again after a
      minute;
  - the platform the download is for ("Windows" or "macOS", the OS the
    launcher runs on) and a speed graph of the last twelve speeds, drawn
    once two are known;
  - **Pause** (then **Resume**) and **Cancel** while the download runs. The
    engine acts at its next downloaded chunk: a paused download says
    "Paused" and shows no time left; a cancelled one is deleted and its app
    goes back to its **Install** or **Update** button. Auto-update does not
    start a cancelled update again until the launcher restarts. Once the
    download is over (verifying, installing), the engine refuses both, so
    the buttons are gone; when it refuses, a message says why.
- **Pending Updates.** Each installed app with a newer version in its release
  manifest: installed and new version, and an **Update** button. It runs the
  same install engine as Update on the card, with the same progress, failure
  and Retry states. Until the engine reports its first step, the button says
  **Queued** and the app is already listed under Active Downloads as
  "Starting…"; from then on, only Active Downloads shows it. The
  card also shows the download size and "Released … ago" when the release
  manifest gives them (see below). **View Changelog** opens the release
  notes under the card, one point per line, and closes them again. They are
  read with the engine's `release_notes` command from the same release
  manifest the install uses (`releaseNotes` in `latest.yml`, `notes` in
  NovaProxy's and NovaQuire's manifest and NovaKey's `latest.json`), only
  when the changelog is first opened, so start and first paint are not
  touched. The panel says when the release has no notes, or why they could
  not be read; a failed read is tried again the next time it is opened.
  When the notes are a link to a GitHub release page
  (`https://github.com/<owner>/<repo>/releases/tag/<tag>`, as NovaProxy and
  NovaQuire write them), the engine also reads that repo's release for the
  new version from the GitHub API (tag `v` + version, then the bare version;
  the bare version first when the link uses it), without a token and with an
  8-second limit. The panel then shows the release's text instead of the
  link: headings, bullet points, bold and inline code are kept; everything
  else, HTML included, is shown as text, and links show their text only
  (the launcher opens no links). Long text wraps and scrolls inside the
  card. When the release is not found (also a private repo), GitHub's rate
  limit is hit, the request times out or fails, or the release has no text,
  the panel shows the link as before.
- **Installed & Up-to-Date.** The other installed apps, with their version.
  An app whose installed version and latest version were both read by the
  last check says "Checked … ago", and the section counts those apps as
  "N apps verified"; before that check has ended, or when it could not read
  the app, it shows the version only and counts "N apps". When no Nova app
  is found, the page says so and links to All Apps.

"… ago" times are reworded every 30 seconds while the page is open.

**Size and release date.** They are read from the same `latest.yml` the
version comes from (electron-builder format, the one the install engine
reads): `releaseDate` for the date, and the `size` of the installer in
`files:`. The size is shown only when `files:` lists exactly one installer:
when it lists several (macOS builds per architecture), the install engine
picks one by architecture, and the launcher does not repeat that choice, so
no size is shown. `latest.json` (NovaKey) and Sparkle appcasts are not read
for either. Neither is cached: they show once the manifests are read after
start.

The new parts take their colours from the theme variables only, so they
follow the dark and light theme like the rest of the page.

## Update badge on the app icon

The number of installed apps with a pending update, the same count as the
Downloads & Updates badge in the sidebar, is also shown on the launcher's
icon (NOV-149):

- **Windows:** a red disc with the count on the launcher's taskbar button
  (1 to 9, then "9+"). Windows has no text badge, so the webview draws the
  disc (16 px times the display scale) and the shell sets it as the taskbar
  overlay icon (`set_update_badge` in `src-tauri/src/main.rs`). Windows
  ignores overlays when the taskbar is set to small buttons.
- **macOS:** the count on the Dock icon (`badgeLabel` of the Dock tile).
  Not yet run on a Mac.
- **Zero** clears the badge on both.
- **When.** Never before first paint: the first badge is set once the first
  lookup of installed apps and latest versions after start has ended. From
  then on it follows every change of the count (a check, an install or
  update ending, auto-update), also while the window is hidden, and is set
  again each time the window gets focus or becomes visible. A count already
  shown is not sent again.
- **Hidden in the tray.** On macOS the Dock icon stays, so the badge stays
  visible. On Windows the overlay belongs to the window's taskbar button,
  which a window hidden in the tray does not have, so the same disc is also
  drawn on the bottom-right of the tray icon; at zero the tray icon is the
  plain app icon again. The tray's menu and clicks are unchanged.

## Auto-update

**Settings > Updates** has an **Update installed apps automatically** switch
(NOV-096); the Downloads & Updates page's summary has the same switch,
**Auto-update apps in background**, and either one changes the same setting.
It is **off by default**; the choice is saved in `localStorage`
(`novalauncher.autoUpdate`) like the theme.

- **When it runs.** Never before first paint, and never before the first
  lookup of installed apps and latest versions after start has ended. From
  then on, after every lookup of installed apps that succeeds (at start, and
  each time the window gets focus or becomes visible), and when the switch is
  turned on. Nothing starts while no lookup has succeeded yet, so a stale
  cached list is never acted on.
- **What it updates.** Every installed app that the Update button would
  offer to update (the same `isNewerVersion` comparison). Each one runs the
  same install engine as **Update**, with the same hash and signature
  checks.
- **Where it shows.** On the card and on the Downloads & Updates page, as
  for an update started by hand: the progress bar under Active Downloads,
  then **Updated**, or **Update failed** with a **Retry** button. The page's
  summary shows the switch turned on.
- **On failure.** The same as a failed Update (see "Installing apps"): a
  download that fails a check is deleted before anything runs, and the card
  keeps the app's version and offers **Retry**. An app whose update failed is not tried
  again automatically until the launcher restarts, and one failure does not
  stop the other apps' updates.

## Launcher self-update

NovaLauncher can update itself (NOV-161). This is separate from
"Auto-update" above, which updates the installed Nova apps with the install
engine; that setting and the engine are not used here. The backend is
NOV-161; the UI (see "In the app" below) is NOV-162.

It uses Tauri's updater, `tauri-plugin-updater` 2.14.1, as NovaQuire does
(NOV-160). The code is in `src-tauri/src/selfupdate/`.

### What happens

- **When it checks.** Once per start, in idle time after first paint
  (`src/ui/selfupdate.js`, called from `main.js`). The check is never waited
  for, and a failed check shows no notice or message; its error is only
  shown in Settings > Launcher updates. Its result is sent as an event.
  **Check for updates** in Settings asks for a check at any time.
- **Version comparison.** The running version (`version` in
  `tauri.conf.json`) is compared with the feed's `version` by semver. Only a
  higher version is an update. A pre-release is older than its release.
  Build metadata (`+…`) is ignored, so a rebuild of the same version is not
  an update.
- **Download.** Asked by the UI. The package is downloaded and its minisign
  signature is checked against the public key built into the app. A package
  that fails the check is never installed: the plugin checks it again
  before installing. `selfupdate/tests.rs` shows a changed package, one
  signed with another key and a signature that is not minisign are all
  refused, by both the install and the download. Progress is sent each time the
  whole percent changes, or every MiB when the size is not known. The
  download may take up to one hour, like the install engine's. The check
  may take 30 seconds.
- **Install.** Asked by the UI. If the package is not downloaded yet, it is
  downloaded and checked first.
  - **Windows:** the plugin starts the NSIS installer in passive mode and
    the launcher quits. The installer starts the new version.
  - **macOS:** the plugin replaces the `.app` bundle in place, then the
    launcher restarts into it. It asks for an admin password when the
    bundle's folder needs one.
  - **macOS, from a read-only location** (NOV-194): a quarantined app
    opened from Downloads or a disk image can run from a temporary
    read-only copy macOS makes (Gatekeeper's App Translocation, under
    `/private/var/folders/.../AppTranslocation/.../d/`), or from the
    read-only disk image itself. It cannot update itself there: the
    install would fail with `Read-only file system (os error 30)`, and it
    would not update the user's real copy anyway. The check sees this
    before anything is downloaded and ends in `error`, and Settings >
    Launcher updates shows the steps instead of the os error. An install
    that still fails with os error 30 shows the same steps. The steps are:
    1. Quit NovaLauncher.
    2. In Finder, drag NovaLauncher.app into the Applications folder.
    3. Open NovaLauncher from Applications.
    4. In Settings, choose **Check for updates**.

    A copy in /Applications, or in any writable folder such as Downloads
    once macOS no longer translocates it, updates in place as before.
    The read-only test creates and removes an empty folder next to the
    bundle; only a read-only volume (os error 30) stops the update, so a
    folder that needs an admin password is left to the updater as before.
  - **While a Nova app installs** (the install engine is running), the
    install is refused with a message, because installing quits the
    launcher.
- **Offline or feed unreachable.** The check ends in the `error` state with
  the reason. Nothing crashes, the UI is unchanged, and the next check
  (manual, or at the next start) tries again. A failed check keeps an
  update already found or downloaded. A failed download or install keeps
  the update, so it can be tried again.
- **Development builds** have no feed (see below). They report
  `unconfigured` and never check.

### In the app

- **Top bar notice.** A small blue tag at the right of the top bar, on every
  page. It shows only while an update waits or runs: **Update available
  v0.2.0**, **Downloading update 42%**, **Restart to update** or
  **Installing update…**. It is hidden in the page until there is something
  to show, so it never changes or delays first paint. Clicking it opens
  Settings. It stays hidden when a check fails, so an offline start shows
  nothing.
- **Settings > Launcher updates.** The panel under Theme and Auto-update
  shows the running version and the state:
  - **Not checked yet**, **Checking…** (the button is busy), or
    **NovaLauncher is up to date**.
  - **Available:** the new version, its release notes from the feed (as
    text, with the same safe subset as release notes elsewhere), and
    **Install update**, which downloads and checks the package.
  - **Downloading:** a progress bar with the percent and the size, or a
    moving bar when the size is not known.
  - **Ready:** **Restart to update** installs it and restarts NovaLauncher.
  - **Installing:** a busy button until the launcher quits.
  - **Error:** the reason, in red. **Check for updates** tries again; it
    keeps an update already downloaded.
  - **No feed** (development builds): says so, and the button is off.
- **Check for updates** is in the same panel. It is off while a check,
  download or install runs.
- **When an action is refused** (for example **Restart to update** while a
  Nova app installs), the reason shows as a short message at the bottom
  right.
- Both themes use their own colours for the notice and the panel.

### Commands and event (for the UI)

| Command | Result |
|---|---|
| `launcher_update_state` | The current state |
| `check_launcher_update` | Checks the feed and resolves with the new state. Never rejects. A check asked while a check, download or install runs is not started; the current state is returned |
| `download_launcher_update` | Downloads and checks the update found by the last check. Rejects with a message |
| `install_launcher_update` | Installs it and restarts into the new version. Rejects with a message. On success it does not return |

Each change of state is also sent as the `launcher-update` event. The state
payload is `{ state, currentVersion, … }`:

| `state` | Extra fields |
|---|---|
| `unconfigured` | none (this build has no feed) |
| `idle` | none (not checked yet) |
| `checking` | none |
| `upToDate` | none |
| `available` | `version`, `notes` (text or `null`) |
| `downloading` | `version`, `percent` (0–100 or `null`), `downloadedBytes`, `totalBytes` (or `null`) |
| `ready` | `version` (downloaded and checked) |
| `installing` | `version` |
| `error` | `message` |

The webview gets no permission of the updater plugin. Everything goes
through these four commands.

### Feed location and format

**Format.** `latest.json`, Tauri's static update format, the same shape as
NovaQuire's feed:

```json
{
  "version": "0.2.0",
  "notes": "NovaLauncher 0.2.0",
  "pub_date": "2026-12-02T10:00:00.000Z",
  "platforms": {
    "windows-x86_64": { "url": "https://<base>/NovaLauncher_0.2.0_x64-setup.exe", "signature": "<text of the .sig file>" },
    "darwin-aarch64": { "url": "https://<base>/NovaLauncher_0.2.0_universal.app.tar.gz", "signature": "<…>" },
    "darwin-x86_64": { "url": "https://<base>/NovaLauncher_0.2.0_universal.app.tar.gz", "signature": "<…>" }
  }
}
```

- Windows gets the NSIS installer. macOS gets one universal `.app.tar.gz`,
  listed for both Mac architectures.
- A platform without a package is left out. An app on that platform then
  ends its check in `error` ("no package for this OS").
- `src-tauri/src/selfupdate/tests.rs` checks that the plugin reads this
  shape.

**Location (decision).** The feed is served from its own public folder,
`<base URL>/latest.json`, with the packages next to it. The recommended
place is a new Cloudflare R2 bucket used only by the launcher, as each Nova
app has its own bucket (NOV-160). Sharing NovaQuire's bucket would make the
two apps overwrite each other's `latest.json`. The URL must be HTTPS: the
app refuses any other feed URL.

**Open question.** No bucket or URL exists yet. Which bucket, account and
public URL (r2.dev or a custom domain) to use is for the owner to decide.
The code does not depend on it: the URL is given at build time. Choose it
before the first public release, because every installed copy keeps the URL
it was built with.

### Build-time settings

The feed URL and the public key are not in the repository. A release build
reads them from the environment when it is compiled:

| Variable | Value |
|---|---|
| `NOVALAUNCHER_UPDATE_FEED_URL` | The full feed URL, `https://<base URL>/latest.json` |
| `NOVALAUNCHER_UPDATER_PUBKEY` | The public key (the text of the `.pub` file `tauri signer generate` writes) |

When either is missing or blank (as in `npm start` and `npm run build`
without them), the build has no feed and reports `unconfigured`. A feed URL
that is not HTTPS turns updates off and prints why. With both set, the
updater plugin is registered with them when the app starts.
`tauri.conf.json` has no `plugins.updater` section. The bundler needs one,
so a bundling build passes it with `--config` (see "Installer and app
bundle").

### How the feed is produced

`scripts/write-update-feed.mjs` writes `latest.json` for a release:

```sh
node scripts/write-update-feed.mjs --tag v0.2.0 --base-url https://<base URL> \
  --windows <path>/NovaLauncher_0.2.0_x64-setup.exe \
  --macos <path>/NovaLauncher_0.2.0_universal.app.tar.gz \
  --notes "What changed" --out latest.json
```

- It reads each package's signature from the `.sig` file next to it.
- The version is the tag without its `v`. It must be the same as `version`
  in `tauri.conf.json` and `Cargo.toml` of that build.
- Notes default to `NovaLauncher <version>`.
- It exits with code 1 and a message for a tag that is not a version, a
  base URL that is not HTTPS, a missing `.sig` file or signature, a file of
  the wrong type or with an unsafe name, or no package at all
  (`scripts/update-feed-lib.js`, tested in `update-feed-lib.test.js`).
- Upload the packages first, then `latest.json` with
  `Cache-Control: no-cache, must-revalidate`. That way the feed never
  points at a file that is not there yet.

### Secrets the release step needs

These live in CI secrets (or the release machine's environment), never in
the repository:

| Secret | Used for |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | The bundler signs the packages and writes the `.sig` files. Private: never commit it |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The password of that key |
| `NOVALAUNCHER_UPDATER_PUBKEY` | The public half, compiled into the app (not secret, but kept with its pair) |
| `NOVALAUNCHER_UPDATE_FEED_URL` | The feed URL compiled into the app |
| `R2_RELEASES_*` | Uploading the packages and `latest.json` to the bucket |
| Apple and Azure signing secrets | Code signing and notarization, as for NovaQuire |

The full list, with every name, is in "Releasing the launcher" below.

Make a key pair just for the launcher, outside the repository and its
worktrees, and add it to the repository's GitHub secrets:

```sh
cargo tauri signer generate -w ~/.tauri/novalauncher.key   # or: npx @tauri-apps/cli signer generate ...
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/novalauncher.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD               # prompts for the value
gh secret set NOVALAUNCHER_UPDATER_PUBKEY < ~/.tauri/novalauncher.key.pub
```

- `signer generate` asks for the password at a prompt. Do not pass it with
  `-p`, which leaves it in the shell history. Do not use `--ci` (also turned
  on when the `CI` environment variable is set): it skips the prompt.
- `gh secret set` reads each value from the file or the prompt, so neither
  the key nor the password is on the command line.
- Keep the private key file and the password somewhere safe (a password
  manager): the secrets cannot be read back from GitHub.

The public key is not put in `tauri.conf.json`: the build takes it from
`NOVALAUNCHER_UPDATER_PUBKEY` (see "Build-time settings").

Installed copies trust only the key they were built with, so a lost private
key means those copies can no longer update.

### Local builds

Releases are built by the release workflow (NOV-168, see "Releasing the
launcher"): it bundles with the Tauri CLI, signs, and publishes the feed.
`tauri.conf.json` still has `bundle.active: false`, so `npm run build` and
`npm start` make a plain executable, not an installer or `.app`. The updater
can only install an NSIS (or MSI) installer on Windows and an `.app.tar.gz`
on macOS. So for a local build:
### Installer and app bundle

The updater can only install an NSIS (or MSI) installer on Windows and an
`.app.tar.gz` on macOS, so `tauri.conf.json` turns bundling on (NOV-177):
`bundle.active: true`, the targets `nsis` (Windows) and `app` (macOS), and
`createUpdaterArtifacts: true`. A Tauri CLI build then makes, next to the
exe or `.app`:

- **Windows:** `src-tauri/target/release/bundle/nsis/NovaLauncher_<version>_x64-setup.exe`,
  which is also the update package, and its signature `….exe.sig`.
- **macOS:** `src-tauri/target/release/bundle/macos/NovaLauncher.app`, its
  update package `NovaLauncher.app.tar.gz` and the signature
  `NovaLauncher.app.tar.gz.sig`.

The `.sig` files are signed with `TAURI_SIGNING_PRIVATE_KEY` (and its
password) from the environment. No key is in the repository.

Only the Tauri CLI bundles. `npm start`, `npm run build` and the build
scripts run plain `cargo`, so they still make a bare executable and need no
key.

To bundle, install the CLI version the release workflow uses
(`cargo install tauri-cli --version 2.12.6 --locked`), write the bundler's
updater settings to a file outside the repository, for example
`updater.json`:

```json
{ "plugins": { "updater": { "endpoints": ["https://<base URL>/latest.json"], "pubkey": "<NOVALAUNCHER_UPDATER_PUBKEY>" } } }
```

then, with `NOVALAUNCHER_UPDATE_FEED_URL`, `NOVALAUNCHER_UPDATER_PUBKEY`,
`TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` set,
run in `src-tauri`:

```sh
cargo tauri build --bundles nsis --config <path>/updater.json   # Windows
cargo tauri build --bundles app --config <path>/updater.json    # macOS
```

The two feed values must be the same in the file and in the environment:
the file is for the bundler, the environment is compiled into the app.
The release workflow (NOV-168) writes this file with
`node scripts/release.mjs build-config`.

What a bundling build does without the signing key (checked with
tauri-cli 2.12.6 on Windows):

| Build | Result |
|---|---|
| `npm start`, `npm run build`, build scripts | Unchanged: a bare executable, no key needed |
| `cargo tauri build` without `--config` | Builds the exe, then stops with `failed to get updater configuration: plugins > updater doesn't exist`. No installer |
| With the updater file, without `TAURI_SIGNING_PRIVATE_KEY` | Makes the installer, then stops with `A public key has been found, but no private key. Make sure to set TAURI_SIGNING_PRIVATE_KEY environment variable.` No `.sig` |
| With the updater file and `--no-sign` | Makes the installer and warns `Updater signing is skipped due to --no-sign flag.` No `.sig`, so it cannot be published |
| With `--config '{"bundle":{"createUpdaterArtifacts":false}}'` | Makes the installer only. Needs no updater file and no key |

A hand-made bundle is not code signed (Authenticode, Developer ID) or
notarized; the release workflow does that.

### Not done yet

- **Release workflow.** It is NOV-168 (PR #9), not merged into `main` yet.
  Until it is, a release can be made only by hand: bundle on each OS as
  above (on macOS add `--target universal-apple-darwin`, as the workflow
  does; the bundle is then under `target/universal-apple-darwin/release/`),
  rename the macOS package and its `.sig` to
  `NovaLauncher_<version>_universal.app.tar.gz(.sig)` as the workflow does,
  run `write-update-feed.mjs`, and upload as described in "How the feed is
  produced".
- **No release yet.** No feed bucket exists (see "Location"), so an install
  has not been run from start to finish on Windows or macOS.

For a bare executable (`npm start`, `npm run build`):

- On Windows, a build with a feed can check and download, but installing
  runs the NSIS installer of the release. It does not replace the bare exe
  it was started from.
- On macOS, a bare binary is not inside an `.app`, so its check ends in
  `error` and nothing is installed. This is on purpose: the updater would
  otherwise replace the whole folder the binary sits in.
- The updater does not use the system proxy settings, the same as the
  install engine.

## Releasing the launcher

`.github/workflows/release.yml` (NOV-168) builds NovaLauncher for Windows
and macOS, uploads the packages to Cloudflare R2, and then publishes the
self-update feed `latest.json` next to them (format and location: "Launcher
self-update" above).

### How to cut a release

1. Set the same new version in `src-tauri/tauri.conf.json` (`version`) and
   `src-tauri/Cargo.toml` (`[package] version`), update `Cargo.lock` with a
   build, and commit.
2. Tag that commit and push the tag:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

3. Watch **Actions > Release**. When it ends green, installed copies find
   the update at their next check.

To build and publish an existing tag again, run the workflow by hand
(**Actions > Release > Run workflow**) and enter the tag. This rebuilds the
packages and replaces them, their `.sig` files and `latest.json` under the
same names. A rebuild has new bytes and a new signature, so the packages
are served with `Cache-Control: no-cache, must-revalidate` like the feed:
a cache always checks with R2 before serving one. Nothing in the bucket
changes unless both builds succeed. Between the package upload and the
`latest.json` upload, a few seconds at the end of **publish-feed**, the
bucket serves the rebuilt packages while the feed still has the old
signatures; an installed copy that downloads in that window fails the
signature check, says so, and gets the update at its next check. If
**publish-feed** itself fails after uploading packages, run it again
(**Re-run failed jobs**) before anything else.

### What the workflow does

1. **check**: stops the release before any build when
   - the tag without its `v` is not the version in `tauri.conf.json` and
     `Cargo.toml` (`node scripts/release.mjs version <tag>`). The feed takes
     its version from the tag and the app reports `tauri.conf.json`'s, so
     a difference would offer the same update on every check;
   - a secret below is not set (each missing one is named);
   - `NOVALAUNCHER_UPDATE_FEED_URL` is not `https://<host>/latest.json`
     (a feed under a folder is refused: see "Where the files land in R2").
2. **build-windows** and **build-macos**, in parallel:
   - Install the Tauri CLI (`cargo install tauri-cli --version 2.12.6`).
   - Build with `cargo tauri build`, merging a release config over
     `tauri.conf.json` (`node scripts/release.mjs build-config`): bundling
     on, `createUpdaterArtifacts: true`, and the feed URL and public key in
     `plugins.updater` for the bundler. The same two values are compiled
     into the app. `tauri.conf.json` itself is not changed.
   - Windows: the NSIS installer, signed with Azure Trusted Signing (as
     NovaQuire), and its updater signature `.sig`.
   - macOS: a universal `.app` signed with the Developer ID and notarized,
     its updater package `.app.tar.gz` with `.sig`, and a `.dmg` for first
     installs. The bundler names the updater package
     `NovaLauncher.app.tar.gz`; the workflow renames it to
     `NovaLauncher_<version>_universal.app.tar.gz`, as the feed expects.
   - Keep the files as run artifacts (`release-windows`, `release-macos`,
     7 days) for **publish-feed**. The build jobs do not write to R2.
3. **publish-feed**, only after both builds succeeded: downloads both run
   artifacts, checks every package and `.sig` is there, writes
   `latest.json` with `scripts/write-update-feed.mjs`, uploads the packages
   to the root of the R2 bucket, and uploads `latest.json` last. All of
   them get `Cache-Control: no-cache, must-revalidate`; the packages are
   not cached as immutable, because publishing a tag again rebuilds them
   under the same names (see above). If any build fails, nothing in the
   bucket changes and installed copies keep the previous release.

The code in `scripts/release.mjs` is in `scripts/release-lib.js`, tested in
`release-lib.test.js`.

### Where the files land in R2

Everything goes to the root of the bucket `R2_RELEASES_BUCKET`, through the
S3-compatible endpoint `https://<R2_RELEASES_ACCOUNT_ID>.r2.cloudflarestorage.com`:

| Key | What it is |
|---|---|
| `latest.json` | The self-update feed. Replaced by each release |
| `NovaLauncher_<version>_x64-setup.exe` (and `.sig`) | Windows installer, and the update package for Windows |
| `NovaLauncher_<version>_universal.app.tar.gz` (and `.sig`) | macOS update package |
| `NovaLauncher_<version>_universal.dmg` | macOS installer for a first install |

The packages are served from the host of the feed URL: for
`NOVALAUNCHER_UPDATE_FEED_URL=https://<public URL>/latest.json` the feed
lists `https://<public URL>/NovaLauncher_<version>_…`. So the feed URL must
be the bucket's public URL (r2.dev or a custom domain) at its root, followed
by `/latest.json`. The check job refuses any other path, such as
`https://<public URL>/launcher/latest.json`.

### Secrets to set

Set these as secrets of the `Production` environment (**Settings >
Environments > Production > Environment secrets**) in the novalauncher
repository. Every job of the workflow runs in that environment, so its
protection rules (required reviewers, allowed branches and tags) apply to
each job. If it limits deployment branches and tags, allow the `v*.*.*`
release tags, or the jobs cannot start. None of the secrets is in the
repository. The workflow uses no GitHub variables.

| Secret | Used for |
|---|---|
| `NOVALAUNCHER_UPDATE_FEED_URL` | `https://<bucket public URL>/latest.json`. Compiled into the app; the packages' URLs are made from it |
| `NOVALAUNCHER_UPDATER_PUBKEY` | Public updater key (the `.pub` text of `tauri signer generate`). Compiled into the app |
| `TAURI_SIGNING_PRIVATE_KEY` | Private updater key: signs the update packages (`.sig`) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Its password |
| `R2_RELEASES_ACCOUNT_ID` | Cloudflare account id; the R2 endpoint is made from it |
| `R2_RELEASES_BUCKET` | The launcher's R2 bucket |
| `R2_RELEASES_ACCESS_KEY_ID` | R2 API token with write access to that bucket: access key id |
| `R2_RELEASES_SECRET_ACCESS_KEY` | Its secret access key |
| `CSC_LINK` | Developer ID Application certificate, `.p12` as base64 |
| `CSC_KEY_PASSWORD` | Password of that `.p12` |
| `APPLE_SIGNING_IDENTITY` | Signing identity, e.g. `Developer ID Application: <name> (<team id>)` |
| `APPLE_ID` | Apple ID that notarizes |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password of that Apple ID |
| `APPLE_TEAM_ID` | Apple team id |
| `AZURE_TRUSTED_SIGNING_ENDPOINT` | Azure Trusted Signing endpoint |
| `AZURE_CODE_SIGNING_ACCOUNT_NAME` | Trusted Signing account name |
| `AZURE_CERT_PROFILE_NAME` | Certificate profile name |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | Service principal allowed to sign |

The names of the R2, Apple and Azure secrets are the ones NovaQuire's
release workflow uses; the values must be the launcher's own (its own
bucket and its own updater key pair, see "Secrets the release step needs").

### Open points

These were not settled by NOV-161, so the workflow takes the smallest choice
that fits it:

- **Bucket layout.** All files at the bucket root, like NovaQuire's bucket.
  The feed URL must therefore be the bucket's public root plus
  `/latest.json`; a feed under a sub-folder is refused by the check job.
- **Secrets setup.** Secrets of the `Production` GitHub environment, like
  NovaQuire.
- **macOS `.dmg`.** Built and uploaded for first installs; nothing links to
  it yet (the launcher is not on novasuite's download page).
- **Signature files.** The bundler's `.sig` files are uploaded next to the
  packages, named `<package>.sig`; the feed carries their text.
