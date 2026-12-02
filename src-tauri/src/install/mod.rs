//! Install engine (NOV-071): installs a Nova product from its release manifest,
//! following the manifest-driven design of NOV-066 (Windows) and NOV-070 (macOS).
//!
//! # Contract with the UI
//!
//! **Command** `install_product` (registered in `main.rs`):
//!
//! ```js
//! await window.__TAURI__.core.invoke('install_product', { productId: 'novapad' })
//! ```
//!
//! - `productId` is a novasuite slug. Only slugs in [`PRODUCTS`] are accepted;
//!   every URL, file name, switch and expected signer comes from the compiled
//!   table and the release manifest, never from the webview.
//! - Resolves (no value) once the app is installed. Rejects with a message
//!   string on any failure. It runs on a background thread, so it never holds
//!   up the window.
//! - A second call for a product that is still installing is rejected at once
//!   and sends no event, so the running install's events stay consistent.
//!
//! **Event** `install-progress` ([`PROGRESS_EVENT`]):
//!
//! ```js
//! window.__TAURI__.event.listen('install-progress', ({ payload }) => { ... })
//! ```
//!
//! Payload: `{ productId, state, percent?, downloadedBytes?, totalBytes?,
//! bytesPerSecond?, message? }`, `state` being one of
//! - `"downloading"` with
//!   - `percent`: an integer 0–100, or `null` when the server sends no size;
//!   - `downloadedBytes`: bytes received so far;
//!   - `totalBytes`: the download's size, or `null` when not sent;
//!   - `bytesPerSecond`: the speed over the last full second, or `null`
//!     during the first second (and the first second after a pause).
//!
//!   Sent each time the whole percent changes, and at least every half
//!   second while bytes arrive.
//! - `"paused"`: the install holds until `resume_install` or `cancel_install`.
//! - `"verifying"`: the hash check; on Windows also the Authenticode check
//!   (of the installer, or of the exe inside a zip).
//! - `"installing"`: the silent installer, the unzip or the copy runs. On
//!   macOS the code-signature check (codesign, Team ID, bundle id, spctl)
//!   runs in this state, on the staged copy of the app, so that what is
//!   checked is what lands; a failed check there ends in `"error"`.
//! - `"done"`: installed.
//! - `"cancelled"`: stopped by `cancel_install`; the download was deleted.
//! - `"error"` with `message`: text that can be shown to the user.
//!
//! Every accepted call ends with exactly one `"done"`, `"cancelled"` or
//! `"error"` event; an unknown product also gets an `"error"` event.
//!
//! **Commands** `pause_install`, `resume_install`, `cancel_install`
//! (`{ productId }`, NOV-103) act on a running install at its next
//! checkpoint: each downloaded chunk, and the moment before `"installing"`.
//! They reject when the product is not installing, and pause and cancel also
//! once `"installing"` was sent: a running installer is never stopped
//! halfway. Hash and signature checks are never skipped; cancel only ends
//! the install early. A pause keeps the HTTP connection open, so a long
//! pause can end in a download error when the server or the one-hour
//! download timeout closes it.
//!
//! **Command** `release_notes` (`{ productId }`, NOV-103) resolves to
//! `{ version, notes, changelog }` (see [`ReleaseNotes`]). `changelog`
//! (NOV-109, [`release_notes_payload`]) is the body of the GitHub release
//! that `notes` links to, looked up by `v` + version then the bare version;
//! `null` when the notes are no such link or the release cannot be read
//! (not found, private repo, rate limit, timeout). Untrusted markdown: the
//! UI must never render it as HTML.
//!
//! # Security rules
//!
//! - A failed hash or signature check aborts the install and deletes the
//!   download. There is no way to continue anyway.
//! - Downloads go to a new temp folder per install (`novalauncher-*` under
//!   the user's temp folder), removed in every outcome.
//! - Asset URLs must be HTTPS on the manifest's own host, without port or
//!   credentials. File names are limited to `[A-Za-z0-9._-]` and the
//!   installer extensions of the OS.
//! - Programs are started with argument arrays and no shell; no manifest value
//!   becomes part of a command line except the validated download path.
//! - Missing data (hash, publisher, silent switch, Team ID) is never guessed:
//!   the install stops with [`InstallError::MissingData`] before any download.

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::Read;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine as _;
use reqwest::Url;

mod github;
mod system;
#[cfg(test)]
mod tests;

pub use github::{release_notes_payload, repo_releases};
pub use system::RealSystem;

/// Name of the progress event sent to the UI (see the module docs).
pub const PROGRESS_EVENT: &str = "install-progress";

/// Same cap as the UI's manifest reads (README "Safety rules").
const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
/// The largest Nova installer seen is about 100 MB (NovaPad, NOV-066).
const MAX_DOWNLOAD_BYTES: u64 = 1024 * 1024 * 1024;

const SILENT_SWITCH_GAP: &str =
    "silent switch: the installer type behind this .exe is not known, so its silent switch is not either";
const APPCAST_GAP: &str = "hash: a Sparkle appcast carries only an edSignature, and novasuite does not \
     publish the product's Sparkle public key to check it with";

/// One step of an install, as sent to the UI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Progress {
    Downloading { percent: Option<u8>, downloaded: u64, total: Option<u64>, bytes_per_second: Option<u64> },
    Verifying,
    Installing,
    Paused,
    Cancelled,
    Done,
    Error(String),
}

impl Progress {
    /// The `install-progress` event payload (see the module docs).
    pub fn payload(&self, product_id: &str) -> serde_json::Value {
        let state = match self {
            Progress::Downloading { .. } => "downloading",
            Progress::Verifying => "verifying",
            Progress::Installing => "installing",
            Progress::Paused => "paused",
            Progress::Cancelled => "cancelled",
            Progress::Done => "done",
            Progress::Error(_) => "error",
        };
        let mut payload = serde_json::json!({ "productId": product_id, "state": state });
        match self {
            Progress::Downloading { percent, downloaded, total, bytes_per_second } => {
                payload["percent"] = serde_json::json!(percent);
                payload["downloadedBytes"] = serde_json::json!(downloaded);
                payload["totalBytes"] = serde_json::json!(total);
                payload["bytesPerSecond"] = serde_json::json!(bytes_per_second);
            }
            Progress::Error(message) => payload["message"] = serde_json::json!(message),
            _ => {}
        }
        payload
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InstallError {
    UnknownProduct(String),
    Busy(String),
    NoRelease(String),
    /// Data the install needs is not published (hash, publisher, silent
    /// switch, Team ID). Never filled in with a guess.
    MissingData(String),
    Unsupported(String),
    BadUrl(String),
    BadFileName(String),
    Manifest(String),
    Download(String),
    HashMismatch,
    Signature(String),
    Install(String),
    /// The user cancelled the install before its installer ran.
    Cancelled,
    /// Pause, resume or cancel for a product that is not being installed.
    NotRunning(String),
    /// Pause or cancel once the installer runs, which cannot be stopped safely.
    Installing(String),
}

impl std::fmt::Display for InstallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            InstallError::UnknownProduct(id) => write!(f, "unknown product {id:?}"),
            InstallError::Busy(id) => write!(f, "{id} is already being installed"),
            InstallError::NoRelease(detail) => write!(f, "no release: {detail}"),
            InstallError::MissingData(detail) => write!(f, "cannot install, missing data: {detail}"),
            InstallError::Unsupported(detail) => write!(f, "cannot install: {detail}"),
            InstallError::BadUrl(detail) => write!(f, "refused download URL: {detail}"),
            InstallError::BadFileName(name) => write!(f, "refused file name {name:?}"),
            InstallError::Manifest(detail) => write!(f, "release manifest: {detail}"),
            InstallError::Download(detail) => write!(f, "download failed: {detail}"),
            InstallError::HashMismatch => {
                write!(f, "the download does not match the hash in the release manifest; it was deleted")
            }
            InstallError::Signature(detail) => {
                write!(f, "signature check failed: {detail}; the download was deleted")
            }
            InstallError::Install(detail) => write!(f, "install failed: {detail}"),
            InstallError::Cancelled => write!(f, "the install was cancelled; the download was deleted"),
            InstallError::NotRunning(id) => write!(f, "{id} is not being installed"),
            InstallError::Installing(id) => {
                write!(f, "{id} is already running its installer; it can no longer be paused or cancelled")
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Os {
    Windows,
    Mac,
}

impl Os {
    /// The OS this build runs on, if the engine supports it.
    pub fn current() -> Option<Os> {
        if cfg!(windows) {
            Some(Os::Windows)
        } else if cfg!(target_os = "macos") {
            Some(Os::Mac)
        } else {
            None
        }
    }

    fn label(self) -> &'static str {
        match self {
            Os::Windows => "Windows",
            Os::Mac => "macOS",
        }
    }

    /// Manifest keys and file-name tokens for the OS (novasuite `platformAliases`).
    fn aliases(self) -> &'static [&'static str] {
        match self {
            Os::Windows => &["windows", "win", "win32", "win64"],
            Os::Mac => &["mac", "macos", "darwin", "osx"],
        }
    }

    /// Installer extensions, best first (novasuite `installerExtensions`).
    fn extensions(self) -> &'static [&'static str] {
        match self {
            Os::Windows => &[".exe", ".msi", ".zip"],
            Os::Mac => &[".dmg", ".pkg", ".zip"],
        }
    }

    fn other(self) -> Os {
        match self {
            Os::Windows => Os::Mac,
            Os::Mac => Os::Windows,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Arch {
    X64,
    Arm64,
}

impl Arch {
    pub fn current() -> Arch {
        if cfg!(target_arch = "aarch64") {
            Arch::Arm64
        } else {
            Arch::X64
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ManifestFormat {
    /// electron-builder `latest.yml` / `latest-mac.yml`, or a `platforms:` yml.
    Yaml,
    /// `latest.json` (NovaKey).
    Json,
    /// Sparkle `appcast.xml`.
    Appcast,
}

/// The installer program behind a `.exe`, which decides its silent switch.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExeInstaller {
    /// NSIS (electron-builder `nsis`, Tauri `nsis`): `/S`.
    Nsis,
}

/// A Windows release shipped as a zip with a program inside, no installer.
#[derive(Clone, Copy, Debug)]
pub struct Portable {
    /// Folder under `%LOCALAPPDATA%\Programs` the zip is copied into.
    pub folder: &'static str,
    /// The program at the top of the zip whose signature is checked.
    pub exe: &'static str,
}

#[derive(Clone, Copy, Debug)]
pub struct WindowsRelease {
    pub manifest_url: &'static str,
    pub format: ManifestFormat,
    /// Installer type behind a `.exe`; `None` when not known.
    pub exe_installer: Option<ExeInstaller>,
    /// Accepted Authenticode signers (the certificate's simple display
    /// name); the signer must equal one of them exactly.
    pub publishers: Option<&'static [&'static str]>,
    pub portable: Option<Portable>,
}

#[derive(Clone, Copy, Debug)]
pub struct MacRelease {
    pub manifest_url: &'static str,
    pub format: ManifestFormat,
    pub bundle_id: &'static str,
    /// Apple Developer Team ID the app must be signed by.
    pub team_id: Option<&'static str>,
}

#[derive(Clone, Copy, Debug)]
pub struct Product {
    pub slug: &'static str,
    pub windows: Option<WindowsRelease>,
    pub mac: Option<MacRelease>,
}

const fn win(
    manifest_url: &'static str,
    format: ManifestFormat,
    exe_installer: Option<ExeInstaller>,
    publishers: Option<&'static [&'static str]>,
    portable: Option<Portable>,
) -> Option<WindowsRelease> {
    Some(WindowsRelease { manifest_url, format, exe_installer, publishers, portable })
}

const fn mac(
    manifest_url: &'static str,
    format: ManifestFormat,
    bundle_id: &'static str,
    team_id: Option<&'static str>,
) -> Option<MacRelease> {
    Some(MacRelease { manifest_url, format, bundle_id, team_id })
}

/// Common names the Azure Trusted Signing certificate that signs the
/// Electron and Tauri apps on Windows has been seen with (see [`PRODUCTS`]).
/// The signer must equal one of them exactly.
const AZURE_SIGNERS: &[&str] = &["Creativeforce.io, Inc.", "CreativeForce inc"];
/// Apple Developer Team ID the macOS apps are signed and notarized with:
/// the `APPLE_TEAM_ID` CI secret, supplied by the owner (NOV-082).
const APPLE_TEAM_ID: &str = "Y5K3N5Y6PY";

/// What the engine may install, compiled in so the webview can only name a
/// slug (NOV-066 option A).
///
/// - Manifest URLs and bundle ids: novasuite `src/lib/products.ts`, as in
///   the snapshot `src/ui/catalog.data.js` (a test keeps them in step).
/// - `.exe` installer types: each product's build config — NovaPad
///   (notepadandmore `electron-builder.yml`), Lumia and NovaGitX
///   (`electron-builder.cjs`), nmtr (`electron-builder.yml`) build `nsis`;
///   NovaQuire (novapdf `tauri.conf.json`, targets `all`) builds Tauri's
///   NSIS. NovaProxy's `tauri.conf.json` has no Windows target, but its
///   release workflow builds `bundles: nsis,msi`
///   (novaproxy `.github/workflows/release.yml:61`) and its manifest writer
///   files `_x64-setup.exe` as `kind: "nsis"`
///   (novaproxy `scripts/write-release-manifest.mjs:45`).
/// - NovaKey's portable folder and exe: novasuite `launch.windows`
///   (`productName` NovaKey, `exe` NovaKey.exe).
///
/// - Authenticode publishers (NOV-076): the leaf certificate's common name
///   on a signed build found on the development machine. Lumia:
///   `lumia/release/Lumia Setup 1.1.4.exe` (and its `win-unpacked`
///   Lumia.exe). NovaKey: `novakey/build/NovaKey.exe`, the file its release
///   workflow signs and zips. The two use different certificates.
/// - NovaPad's publisher (NOV-079): `CN=CreativeForce inc`, the
///   `publisherName` electron-builder copied from `AZURE_PUBLISHER_NAME` into
///   notepadandmore `dist/win-unpacked/resources/app-update.yml:7-8`; its
///   updater checks new releases against the same name. The common name is
///   Lumia's signer. The `NovaPad.exe` next to that file is unsigned, so no
///   NovaPad signature has been seen.
/// - nmtr, NovaProxy and NovaQuire publishers (NOV-082): the owner gave the
///   `AZURE_PUBLISHER_NAME` secret as `CN=CreativeForce Inc`. The check
///   compares the certificate's simple display name exactly, so the pin is
///   the common name without `CN=`, in the case the certificate has
///   (`CreativeForce inc` on Lumia's signed build; NovaPad's recorded
///   secret agrees). nmtr signs through electron-builder `azureSignOptions`
///   (nmtr `electron-builder.cjs:82`), as Lumia and NovaPad do; NovaProxy
///   (novaproxy `.github/workflows/release.yml:107-138`) and NovaQuire
///   (novapdf `.github/workflows/release.yml:156-198`) sign with the same
///   Azure account and certificate profile secrets.
/// - NovaGitX publisher (NOV-090): its `win` build signs through
///   electron-builder `azureSignOptions`, `publisherName` from
///   `AZURE_PUBLISHER_NAME` (novagitx `electron-builder.cjs:21-31, 96-102`,
///   novapizza/novagitx#19); `CSC_LINK` is for its macOS job only.
/// - Second Azure signer name (NOV-098): a real Lumia v3.0.2 update was
///   refused with 'signed by "Creativeforce.io, Inc.", expected
///   "CreativeForce inc"'. Every product pinned to [`AZURE_SIGNERS`] accepts
///   both names; NovaKey keeps its own single pin.
/// - Team IDs (NOV-082): every macOS release workflow signs and notarizes
///   with the `APPLE_TEAM_ID` secret, whose value the owner supplied.
///
/// Gap, left `None` on purpose: the Team ID of the appcast products, which
/// the appcast gap blocks anyway. For those, `install_product` stops with a
/// "missing data" error before any download.
pub const PRODUCTS: &[Product] = &[
    Product {
        slug: "novapad",
        windows: win(
            "https://pub-d2278ebfc6e74887b1c58c069c7119e7.r2.dev/latest.yml",
            ManifestFormat::Yaml,
            Some(ExeInstaller::Nsis),
            // notepadandmore dist/win-unpacked/resources/app-update.yml:7-8
            Some(AZURE_SIGNERS),
            None,
        ),
        mac: mac(
            "https://pub-d2278ebfc6e74887b1c58c069c7119e7.r2.dev/latest-mac.yml",
            ManifestFormat::Yaml,
            "com.novapad.app",
            Some(APPLE_TEAM_ID),
        ),
    },
    Product {
        slug: "lumia",
        windows: win(
            "https://release.lumia.asia/latest.yml",
            ManifestFormat::Yaml,
            Some(ExeInstaller::Nsis),
            Some(AZURE_SIGNERS),
            None,
        ),
        mac: mac(
            "https://release.lumia.asia/latest-mac.yml",
            ManifestFormat::Yaml,
            "com.lumia.app",
            Some(APPLE_TEAM_ID),
        ),
    },
    Product {
        slug: "novafinder",
        windows: None,
        mac: mac(
            "https://pub-de252b6499d04b519a15bbeb1b89f4ec.r2.dev/latest-mac.yml",
            ManifestFormat::Yaml,
            "com.novafinder.app",
            Some(APPLE_TEAM_ID),
        ),
    },
    Product {
        slug: "novagitx",
        windows: win(
            "https://pub-1841f7e00ed14c2da91ef9b585ba06e8.r2.dev/latest.yml",
            ManifestFormat::Yaml,
            Some(ExeInstaller::Nsis),
            // novagitx electron-builder.cjs:96-102 azureSignOptions
            // (AZURE_PUBLISHER_NAME), novapizza/novagitx#19
            Some(AZURE_SIGNERS),
            None,
        ),
        mac: mac(
            "https://pub-1841f7e00ed14c2da91ef9b585ba06e8.r2.dev/latest-mac.yml",
            ManifestFormat::Yaml,
            "com.novagitx.app",
            Some(APPLE_TEAM_ID),
        ),
    },
    Product {
        slug: "novaclipboard",
        windows: None,
        mac: mac(
            "https://pub-4ab8b2cc0203430fbd129ff8f2b54b00.r2.dev/appcast.xml",
            ManifestFormat::Appcast,
            "io.haunc.NovaClipboard",
            None,
        ),
    },
    Product {
        slug: "novakey",
        windows: win(
            "https://pub-7caaa511a0944e589f8c9a3382975fbd.r2.dev/latest/latest.json",
            ManifestFormat::Json,
            None,
            Some(&["Creativeforce.io, Inc."]),
            Some(Portable { folder: "NovaKey", exe: "NovaKey.exe" }),
        ),
        // An input method: it belongs in ~/Library/Input Methods, not
        // Applications, so the .app copy below would be wrong for it. Its
        // appcast has no hash either, so the engine stops before that.
        mac: mac(
            "https://pub-7caaa511a0944e589f8c9a3382975fbd.r2.dev/latest/appcast.xml",
            ManifestFormat::Appcast,
            "com.novakey.inputmethod",
            None,
        ),
    },
    Product {
        slug: "nmtr",
        windows: win(
            "https://pub-153a98778378495eb01f90435c7b392a.r2.dev/latest.yml",
            ManifestFormat::Yaml,
            Some(ExeInstaller::Nsis),
            Some(AZURE_SIGNERS),
            None,
        ),
        mac: mac(
            "https://pub-153a98778378495eb01f90435c7b392a.r2.dev/latest-mac.yml",
            ManifestFormat::Yaml,
            "com.nmtr.app",
            Some(APPLE_TEAM_ID),
        ),
    },
    Product {
        slug: "novaproxy",
        windows: win(
            "https://pub-4aa88a825303408b9dd0b955b27b5fc1.r2.dev/latest.yml",
            ManifestFormat::Yaml,
            // novaproxy scripts/write-release-manifest.mjs:45
            Some(ExeInstaller::Nsis),
            Some(AZURE_SIGNERS),
            None,
        ),
        mac: mac(
            "https://pub-4aa88a825303408b9dd0b955b27b5fc1.r2.dev/latest.yml",
            ManifestFormat::Yaml,
            "dev.novaproxy.app",
            Some(APPLE_TEAM_ID),
        ),
    },
    Product {
        slug: "novapdf",
        windows: win(
            "https://pub-f471741c70ed433f917ba138adae64f5.r2.dev/latest.yml",
            ManifestFormat::Yaml,
            Some(ExeInstaller::Nsis),
            Some(AZURE_SIGNERS),
            None,
        ),
        mac: mac(
            "https://pub-f471741c70ed433f917ba138adae64f5.r2.dev/latest.yml",
            ManifestFormat::Yaml,
            "io.novapdf.app",
            Some(APPLE_TEAM_ID),
        ),
    },
];

/// Expected digest of the download, decoded from the manifest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Hash {
    Sha512(Vec<u8>),
    Sha256(Vec<u8>),
}

/// The installer picked from a manifest, already validated.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Asset {
    pub url: Url,
    pub file_name: String,
    pub hash: Hash,
}

/// The OS calls of an install, kept behind a trait so the tests need no
/// network, installer, signature or disk image. `RealSystem` is the real one.
pub trait System {
    /// GET over HTTPS; fails above `max_bytes`.
    fn fetch_text(&self, url: &Url, max_bytes: u64) -> Result<String, String>;
    /// GET of a GitHub REST API URL over HTTPS; `Ok(None)` on HTTP 404.
    fn fetch_github(&self, url: &Url, max_bytes: u64) -> Result<Option<String>, String>;
    /// GET over HTTPS into the new file `dest`; fails above `max_bytes`.
    /// Calls `progress(0, total)` once the response starts, then
    /// `progress(done, total)` as bytes arrive; `total` is `None` when the
    /// server sends no size. Stops with an error as soon as `progress`
    /// returns `Break`. `progress` may block (a paused download).
    fn download(
        &self,
        url: &Url,
        dest: &Path,
        max_bytes: u64,
        progress: &mut dyn FnMut(u64, Option<u64>) -> ControlFlow<()>,
    ) -> Result<(), String>;
    /// The clock the download speed is measured with.
    fn now(&self) -> Instant;
    /// Folder the per-install temp folder is created in.
    fn temp_root(&self) -> PathBuf;
    /// Entry names of a zip, as stored.
    fn list_zip(&self, zip: &Path) -> Result<Vec<String>, String>;
    fn extract_zip(&self, zip: &Path, dest: &Path) -> Result<(), String>;
    /// Windows: trusted Authenticode signature whose signer is one of `publishers`.
    fn verify_authenticode(&self, file: &Path, publishers: &[&str]) -> Result<(), String>;
    /// Windows: the System32 folder (msiexec.exe).
    fn system32(&self) -> PathBuf;
    /// Runs a program without a shell and waits; fails on a non-zero exit.
    fn run(&self, program: &Path, args: &[OsString]) -> Result<(), String>;
    /// Windows: `%LOCALAPPDATA%\Programs`.
    fn programs_dir(&self) -> Result<PathBuf, String>;
    /// macOS: mounts a disk image read-only under `mount_root`; returns the mount point.
    fn attach_dmg(&self, dmg: &Path, mount_root: &Path) -> Result<PathBuf, String>;
    fn detach_dmg(&self, mount: &Path) -> Result<(), String>;
    /// macOS: copies an app bundle into the existing, empty folder `dest`.
    fn copy_app(&self, app: &Path, dest: &Path) -> Result<(), String>;
    /// macOS: valid code signature, Gatekeeper assessment, pinned Team ID and bundle id.
    fn verify_app(&self, app: &Path, team_id: &str, bundle_id: &str) -> Result<(), String>;
    /// macOS: where apps go, first writable wins (`/Applications`, `~/Applications`).
    fn mac_app_dirs(&self) -> Vec<PathBuf>;
}

/// One installer listed in a manifest, before validation.
#[derive(Default)]
struct Entry {
    url: String,
    sha512: Option<String>,
    sha256: Option<String>,
}

/// Picks this OS's and architecture's installer from a release manifest and
/// validates its URL, file name and hash.
pub fn parse_manifest(
    text: &str,
    format: ManifestFormat,
    os: Os,
    arch: Arch,
    manifest_url: &Url,
) -> Result<Asset, InstallError> {
    let entries = match format {
        ManifestFormat::Yaml => yaml_entries(text, os),
        ManifestFormat::Json => json_entries(text, os)?,
        ManifestFormat::Appcast => return Err(InstallError::MissingData(APPCAST_GAP.into())),
    };
    let entry = pick_entry(entries, os, arch)
        .ok_or_else(|| InstallError::Manifest(format!("no {} installer is listed", os.label())))?;
    let url = asset_url(&entry.url, manifest_url)?;
    let file_name = asset_file_name(&url, os)?;
    let hash = entry_hash(&entry)?;
    Ok(Asset { url, file_name, hash })
}

/// Reads the `files:` list and the `<os>…:` blocks of a yml manifest. Only
/// the flat `key: value` lines these manifests use are understood.
fn yaml_entries(text: &str, os: Os) -> Vec<Entry> {
    let mut entries = Vec::new();
    let mut current: Option<Entry> = None;
    // Indent of the `files:` or platform key whose block is being read.
    let mut block: Option<usize> = None;
    for line in text.lines() {
        let body = line.trim_start();
        if body.is_empty() || body.starts_with('#') {
            continue;
        }
        let indent = line.len() - body.len();
        let (item_start, body) = match body.strip_prefix("- ") {
            Some(rest) => (true, rest.trim_start()),
            None => (false, body),
        };
        if let Some(block_indent) = block {
            if indent < block_indent || (indent == block_indent && !item_start) {
                entries.extend(current.take());
                block = None;
            }
        }
        let Some((key, value)) = key_value(body) else { continue };
        if block.is_none() {
            if value.is_empty() && !item_start && (key == "files" || matches_os(key, os)) {
                block = Some(indent);
            }
            continue;
        }
        if item_start || (key == "url" && current.as_ref().is_some_and(|entry| !entry.url.is_empty())) {
            entries.extend(current.take());
        }
        let entry = current.get_or_insert_with(Entry::default);
        match key {
            "url" => entry.url = value.to_owned(),
            "sha512" => entry.sha512 = Some(value.to_owned()),
            "sha256" => entry.sha256 = Some(value.to_owned()),
            _ => {}
        }
    }
    entries.extend(current);
    entries
}

/// `key: value` with the value unquoted and a trailing ` #` comment removed.
fn key_value(body: &str) -> Option<(&str, &str)> {
    let (key, value) = body.split_once(':')?;
    let key = key.trim();
    let key_chars = |b: u8| b.is_ascii_alphanumeric() || b"._-".contains(&b);
    if key.is_empty() || !key.bytes().all(key_chars) {
        return None;
    }
    let value = value.split(" #").next().unwrap_or("").trim();
    let unquoted = ['\'', '"']
        .iter()
        .find_map(|&q| value.strip_prefix(q).and_then(|rest| rest.strip_suffix(q)));
    Some((key, unquoted.unwrap_or(value)))
}

/// `windows`, `windows-x86_64`, `darwin_aarch64`… (novasuite `keyMatchesPlatform`).
fn matches_os(key: &str, os: Os) -> bool {
    let key = key.to_ascii_lowercase();
    os.aliases().iter().any(|alias| {
        key == *alias
            || key.strip_prefix(alias).is_some_and(|rest| rest.starts_with('-') || rest.starts_with('_'))
    })
}

fn json_entries(text: &str, os: Os) -> Result<Vec<Entry>, InstallError> {
    use serde_json::Value;
    let root: Value =
        serde_json::from_str(text).map_err(|error| InstallError::Manifest(format!("not valid JSON: {error}")))?;
    let root = root.as_object().ok_or_else(|| InstallError::Manifest("not a JSON object".into()))?;
    let nested = root.get("platforms").and_then(Value::as_object);
    let mut entries = Vec::new();
    for (key, value) in root.iter().chain(nested.into_iter().flat_map(|platforms| platforms.iter())) {
        if matches_os(key, os) {
            collect_json(value, &mut entries);
        }
    }
    if entries.is_empty() {
        collect_json(&Value::Object(root.clone()), &mut entries);
    }
    Ok(entries)
}

fn collect_json(value: &serde_json::Value, out: &mut Vec<Entry>) {
    use serde_json::Value;
    match value {
        Value::String(url) => out.push(Entry { url: url.trim().to_owned(), ..Entry::default() }),
        Value::Array(items) => items.iter().for_each(|item| collect_json(item, out)),
        Value::Object(map) => {
            if let Some(url) = map.get("url").and_then(Value::as_str) {
                let text = |key: &str| map.get(key).and_then(Value::as_str).map(str::to_owned);
                out.push(Entry { url: url.trim().to_owned(), sha512: text("sha512"), sha256: text("sha256") });
            }
        }
        _ => {}
    }
}

/// Exact architecture first, then unmarked builds, then installer type in
/// novasuite's order (`pickAssetFromFiles`). Files named for the other OS
/// and repeated entries are dropped.
fn pick_entry(entries: Vec<Entry>, os: Os, arch: Arch) -> Option<Entry> {
    let mut candidates: Vec<Entry> = Vec::new();
    for entry in entries {
        let fresh = !candidates.iter().any(|seen| seen.url == entry.url);
        if !entry.url.is_empty() && fresh && !names_os(&entry.url, os.other()) {
            candidates.push(entry);
        }
    }
    let extension_rank = |url: &str| {
        let url = url.to_ascii_lowercase();
        os.extensions().iter().position(|ext| url.ends_with(ext)).unwrap_or(os.extensions().len())
    };
    let arch_rank = |url: &str| match arch_of(url) {
        Some(found) if found == arch => 0,
        None => 1,
        Some(_) => 2,
    };
    candidates.sort_by_key(|entry| (arch_rank(&entry.url), extension_rank(&entry.url)));
    candidates.into_iter().next()
}

fn arch_of(url: &str) -> Option<Arch> {
    let url = url.to_ascii_lowercase();
    if url.contains("arm64") || url.contains("aarch64") {
        Some(Arch::Arm64)
    } else if ["x64", "x86_64", "amd64", "intel"].iter().any(|tag| url.contains(tag)) {
        Some(Arch::X64)
    } else {
        None
    }
}

/// Whether the file name has a token naming `os` (`NovaPad-1.0-mac-x64.zip`).
fn names_os(url: &str, os: Os) -> bool {
    let name = url.rsplit('/').next().unwrap_or(url).to_ascii_lowercase();
    name.split(['-', '_', '.', ' ']).any(|token| os.aliases().contains(&token))
}

/// Resolves the asset against the manifest URL and keeps it on that host.
fn asset_url(raw: &str, manifest_url: &Url) -> Result<Url, InstallError> {
    let url = manifest_url.join(raw).map_err(|error| InstallError::BadUrl(format!("{raw:?}: {error}")))?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(InstallError::BadUrl("the URL carries credentials".into()));
    }
    if url.scheme() != "https" {
        return Err(InstallError::BadUrl(format!("{url}: only https is allowed")));
    }
    if url.host_str() != manifest_url.host_str() || url.port().is_some() {
        let host = manifest_url.host_str().unwrap_or("");
        return Err(InstallError::BadUrl(format!("{url}: not on the manifest's host {host}")));
    }
    Ok(url)
}

fn asset_file_name(url: &Url, os: Os) -> Result<String, InstallError> {
    let name = url.path_segments().and_then(|mut segments| segments.next_back()).unwrap_or("");
    let lower = name.to_ascii_lowercase();
    if !is_safe_file_name(name) || !os.extensions().iter().any(|ext| lower.ends_with(ext)) {
        return Err(InstallError::BadFileName(name.to_owned()));
    }
    Ok(name.to_owned())
}

/// Plain names only: no separators, escapes, spaces, `..` or leading dot.
fn is_safe_file_name(name: &str) -> bool {
    (1..=128).contains(&name.len())
        && !name.starts_with('.')
        && !name.contains("..")
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

fn entry_hash(entry: &Entry) -> Result<Hash, InstallError> {
    if let Some(text) = &entry.sha512 {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(text.trim())
            .map_err(|_| InstallError::Manifest("the sha512 is not base64".into()))?;
        return match bytes.len() {
            64 => Ok(Hash::Sha512(bytes)),
            _ => Err(InstallError::Manifest("the sha512 is not 64 bytes long".into())),
        };
    }
    if let Some(text) = &entry.sha256 {
        return decode_hex(text.trim())
            .filter(|bytes| bytes.len() == 32)
            .map(Hash::Sha256)
            .ok_or_else(|| InstallError::Manifest("the sha256 is not 64 hex digits".into()));
    }
    Err(InstallError::MissingData(format!(
        "hash: the release manifest lists no sha512 or sha256 for {}",
        entry.url
    )))
}

fn decode_hex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}

const APPCAST_NOTES_GAP: &str = "release notes are only read from latest.yml or latest.json, not a Sparkle appcast";

/// A product's latest release as View Changelog shows it (NOV-103), read
/// from the release manifest the install uses: electron-builder's
/// `releaseNotes`, else the `notes` of NovaProxy and NovaQuire (a link to
/// their release page) and of NovaKey's latest.json. Plain text; the UI must
/// never render it as HTML.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReleaseNotes {
    pub version: Option<String>,
    pub notes: Option<String>,
}

impl ReleaseNotes {
    /// The `release_notes` command's value (see the module docs).
    pub fn payload(&self) -> serde_json::Value {
        serde_json::json!({ "version": self.version, "notes": self.notes })
    }
}

/// Reads the release notes of `product_id` for `os` from its manifest.
pub fn release_notes(
    products: &[Product],
    product_id: &str,
    os: Os,
    system: &dyn System,
) -> Result<ReleaseNotes, InstallError> {
    let product = find_product(products, product_id)?;
    let release = match os {
        Os::Windows => product.windows.map(|release| (release.manifest_url, release.format)),
        Os::Mac => product.mac.map(|release| (release.manifest_url, release.format)),
    };
    let (manifest_url, format) = release
        .ok_or_else(|| InstallError::NoRelease(format!("{} has no {} release", product.slug, os.label())))?;
    if format == ManifestFormat::Appcast {
        return Err(InstallError::Unsupported(APPCAST_NOTES_GAP.into()));
    }
    let (_, text) = fetch_manifest(system, manifest_url)?;
    parse_release_notes(&text, format)
}

pub fn parse_release_notes(text: &str, format: ManifestFormat) -> Result<ReleaseNotes, InstallError> {
    use serde_json::Value;
    match format {
        ManifestFormat::Yaml => Ok(yaml_release_notes(text)),
        ManifestFormat::Json => {
            let root: Value = serde_json::from_str(text)
                .map_err(|error| InstallError::Manifest(format!("not valid JSON: {error}")))?;
            let root = root.as_object().ok_or_else(|| InstallError::Manifest("not a JSON object".into()))?;
            let text = |key: &str| {
                root.get(key).and_then(Value::as_str).filter(|value| !value.trim().is_empty()).map(str::to_owned)
            };
            Ok(ReleaseNotes { version: text("version"), notes: text("notes") })
        }
        ManifestFormat::Appcast => Err(InstallError::Unsupported(APPCAST_NOTES_GAP.into())),
    }
}

/// Top-level `version`, `releaseNotes` and `notes` only: platform blocks
/// may carry keys of the same name.
fn yaml_release_notes(text: &str) -> ReleaseNotes {
    let lines: Vec<&str> = text.lines().collect();
    let (mut version, mut release_notes, mut notes) = (None, None, None);
    for (i, line) in lines.iter().enumerate() {
        if line.starts_with([' ', '\t', '-', '#']) {
            continue;
        }
        let Some((key, raw)) = line.split_once(':') else { continue };
        let slot = match key.trim() {
            "version" => &mut version,
            "releaseNotes" => &mut release_notes,
            "notes" => &mut notes,
            _ => continue,
        };
        *slot = yaml_scalar(raw.trim(), &lines[i + 1..]).filter(|value| !value.trim().is_empty());
    }
    ReleaseNotes { version, notes: release_notes.or(notes) }
}

/// A YAML scalar: quoted, a `|` block over the indented lines that follow,
/// or plain with a trailing ` #` comment removed.
fn yaml_scalar(raw: &str, following: &[&str]) -> Option<String> {
    match raw.chars().next() {
        Some('"') => double_quoted(&raw[1..]),
        Some('\'') => single_quoted(&raw[1..]),
        Some('|' | '>') => Some(block_scalar(following)),
        _ => Some(raw.split(" #").next().unwrap_or("").trim().to_owned()),
    }
}

/// The text after the opening `"`, up to the closing one; `None` if unclosed.
fn double_quoted(body: &str) -> Option<String> {
    let mut out = String::new();
    let mut chars = body.chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => return Some(out),
            '\\' => match chars.next()? {
                'n' => out.push('\n'),
                't' => out.push('\t'),
                other => out.push(other),
            },
            c => out.push(c),
        }
    }
    None
}

/// The text after the opening `'`, up to the closing one, `''` being a
/// quote; `None` if unclosed.
fn single_quoted(body: &str) -> Option<String> {
    let mut out = String::new();
    let mut chars = body.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\'' {
            out.push(c);
        } else if chars.next_if_eq(&'\'').is_some() {
            out.push('\'');
        } else {
            return Some(out);
        }
    }
    None
}

/// The indented lines of a block, less the first line's indent, without
/// trailing blank lines.
fn block_scalar(following: &[&str]) -> String {
    let body: Vec<&str> = following
        .iter()
        .take_while(|line| line.trim().is_empty() || line.starts_with([' ', '\t']))
        .copied()
        .collect();
    let indent_of = |line: &str| line.len() - line.trim_start().len();
    let indent = body.iter().find(|line| !line.trim().is_empty()).map_or(0, |line| indent_of(line));
    let lines: Vec<&str> = body.iter().map(|line| &line[indent_of(line).min(indent)..]).collect();
    lines.join("\n").trim_end().to_owned()
}

/// Compares the file's digest with the manifest's.
pub fn verify_hash(file: &Path, expected: &Hash) -> Result<(), InstallError> {
    let (actual, wanted) = match expected {
        Hash::Sha512(wanted) => (digest_file::<sha2::Sha512>(file)?, wanted),
        Hash::Sha256(wanted) => (digest_file::<sha2::Sha256>(file)?, wanted),
    };
    if &actual == wanted {
        Ok(())
    } else {
        Err(InstallError::HashMismatch)
    }
}

fn digest_file<D: sha2::Digest>(file: &Path) -> Result<Vec<u8>, InstallError> {
    let read_error = |error: std::io::Error| InstallError::Install(format!("could not read the download: {error}"));
    let mut reader = fs::File::open(file).map_err(read_error)?;
    let mut hasher = D::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let read = reader.read(&mut buffer).map_err(read_error)?;
        if read == 0 {
            return Ok(hasher.finalize().to_vec());
        }
        hasher.update(&buffer[..read]);
    }
}

/// A zip entry that stays inside the folder it is extracted to (zip-slip).
pub fn is_safe_archive_entry(entry: &str) -> bool {
    !entry.is_empty()
        && !entry.starts_with('/')
        && !entry.contains(['\\', ':', '\0'])
        && entry.split('/').all(|part| part != "..")
}

/// The program and arguments that install `file` silently, per package type:
/// NSIS `/S`; MSI `msiexec /i <file> /qn /norestart`.
pub fn installer_command(
    exe_installer: Option<ExeInstaller>,
    file: &Path,
    system32: &Path,
) -> Result<(PathBuf, Vec<OsString>), InstallError> {
    let extension = file.extension().and_then(OsStr::to_str).map(str::to_ascii_lowercase);
    match (extension.as_deref(), exe_installer) {
        (Some("msi"), _) => Ok((
            system32.join("msiexec.exe"),
            vec!["/i".into(), file.as_os_str().to_owned(), "/qn".into(), "/norestart".into()],
        )),
        (Some("exe"), Some(ExeInstaller::Nsis)) => Ok((file.to_path_buf(), vec!["/S".into()])),
        (Some("exe"), None) => Err(InstallError::MissingData(SILENT_SWITCH_GAP.into())),
        _ => Err(InstallError::Unsupported(format!("{} is not an .exe or .msi installer", file.display()))),
    }
}

/// The installs that run, each with its pause and cancel requests.
static RUNNING: Mutex<BTreeMap<String, Arc<Control>>> = Mutex::new(BTreeMap::new());

fn running() -> MutexGuard<'static, BTreeMap<String, Arc<Control>>> {
    RUNNING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Pause and cancel requests for one running install, read by the install
/// at its checkpoints: each downloaded chunk, and just before its installer
/// (or app copy) starts.
#[derive(Default)]
pub struct Control {
    state: Mutex<ControlState>,
    changed: Condvar,
}

#[derive(Default)]
struct ControlState {
    paused: bool,
    cancelled: bool,
    /// The installer has started; pause and cancel are refused from here on.
    installing: bool,
}

impl Control {
    fn lock(&self) -> MutexGuard<'_, ControlState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn request(&self, slug: &str, change: impl FnOnce(&mut ControlState)) -> Result<(), InstallError> {
        let mut state = self.lock();
        if state.installing {
            return Err(InstallError::Installing(slug.to_owned()));
        }
        change(&mut state);
        self.changed.notify_all();
        Ok(())
    }

    /// Waits while paused, reporting `Paused` once; fails once cancelled.
    /// Returns whether it waited.
    fn checkpoint(&self, report: &mut dyn FnMut(Progress)) -> Result<bool, InstallError> {
        self.wait_while_paused(report, false)
    }

    /// The checkpoint; with `then_install`, marks the installer as started
    /// under the same lock that saw neither pause nor cancel, so no request
    /// can be accepted in between and then ignored.
    fn wait_while_paused(&self, report: &mut dyn FnMut(Progress), then_install: bool) -> Result<bool, InstallError> {
        let mut waited = false;
        let mut state = self.lock();
        loop {
            if state.cancelled {
                return Err(InstallError::Cancelled);
            }
            if !state.paused {
                state.installing |= then_install;
                return Ok(waited);
            }
            if waited {
                state = self.changed.wait(state).unwrap_or_else(PoisonError::into_inner);
            } else {
                // Reported without the lock, so pause/resume/cancel never wait on the UI.
                waited = true;
                drop(state);
                report(Progress::Paused);
                state = self.lock();
            }
        }
    }

    /// The last checkpoint: from here the installer runs and can no longer
    /// be paused or cancelled.
    fn start_installing(&self, report: &mut dyn FnMut(Progress)) -> Result<(), InstallError> {
        self.wait_while_paused(report, true)?;
        report(Progress::Installing);
        Ok(())
    }
}

/// Marks a product as installing until dropped.
pub struct InFlight(String, Arc<Control>);

impl InFlight {
    fn control(&self) -> &Control {
        &self.1
    }
}

impl Drop for InFlight {
    fn drop(&mut self) {
        running().remove(&self.0);
    }
}

/// Refuses a second install of a product while one runs.
pub fn begin(slug: &str) -> Result<InFlight, InstallError> {
    let mut running = running();
    if running.contains_key(slug) {
        return Err(InstallError::Busy(slug.to_owned()));
    }
    let control = Arc::new(Control::default());
    running.insert(slug.to_owned(), Arc::clone(&control));
    Ok(InFlight(slug.to_owned(), control))
}

/// Whether any product install runs (NOV-161: the launcher's own update
/// waits until none does). Not implemented yet.
pub fn any_running() -> bool {
    false
}

fn short_id(product_id: &str) -> String {
    product_id.chars().take(40).collect()
}

fn control_of(product_id: &str) -> Result<Arc<Control>, InstallError> {
    running().get(product_id).cloned().ok_or_else(|| InstallError::NotRunning(short_id(product_id)))
}

/// Cancels a running install at its next checkpoint; its download is deleted
/// with its temp folder. Refused once the installer runs.
pub fn cancel(product_id: &str) -> Result<(), InstallError> {
    control_of(product_id)?.request(product_id, |state| state.cancelled = true)
}

/// Holds a running install at its next checkpoint until [`resume`] or
/// [`cancel`]. Refused once the installer runs.
pub fn pause(product_id: &str) -> Result<(), InstallError> {
    control_of(product_id)?.request(product_id, |state| state.paused = true)
}

pub fn resume(product_id: &str) -> Result<(), InstallError> {
    control_of(product_id)?.request(product_id, |state| state.paused = false)
}

/// Installs `product_id` from `products` and reports each step, ending with
/// `Done` or `Error` (none for `Busy`: see the module docs).
pub fn run_install(
    products: &[Product],
    product_id: &str,
    os: Os,
    arch: Arch,
    system: &dyn System,
    report: &mut dyn FnMut(Progress),
) -> Result<(), InstallError> {
    let result = find_product(products, product_id).and_then(|product| {
        let running = begin(product.slug)?;
        install(product, os, arch, system, running.control(), report)
    });
    match &result {
        Ok(()) => report(Progress::Done),
        Err(InstallError::Busy(_)) => {}
        Err(InstallError::Cancelled) => report(Progress::Cancelled),
        Err(error) => report(Progress::Error(error.to_string())),
    }
    result
}

fn find_product<'a>(products: &'a [Product], product_id: &str) -> Result<&'a Product, InstallError> {
    products
        .iter()
        .find(|product| product.slug == product_id)
        .ok_or_else(|| InstallError::UnknownProduct(short_id(product_id)))
}

/// What an install needs from the table, checked before any network use.
enum Target {
    Windows { release: WindowsRelease, publishers: &'static [&'static str] },
    Mac { team_id: &'static str, bundle_id: &'static str },
}

fn plan(product: &Product, os: Os) -> Result<(&'static str, ManifestFormat, Target), InstallError> {
    let no_release = || InstallError::NoRelease(format!("{} has no {} release", product.slug, os.label()));
    let (manifest_url, format, target) = match os {
        Os::Windows => {
            let release = product.windows.ok_or_else(no_release)?;
            let publishers = release.publishers.filter(|names| !names.is_empty()).ok_or_else(|| {
                InstallError::MissingData(format!(
                    "Authenticode publisher for {}: no source lists the expected signer",
                    product.slug
                ))
            })?;
            (release.manifest_url, release.format, Target::Windows { release, publishers })
        }
        Os::Mac => {
            let release = product.mac.ok_or_else(no_release)?;
            let team_id = release.team_id.ok_or_else(|| {
                InstallError::MissingData(format!("Team ID for {}: no source lists it", product.slug))
            })?;
            (release.manifest_url, release.format, Target::Mac { team_id, bundle_id: release.bundle_id })
        }
    };
    if format == ManifestFormat::Appcast {
        return Err(InstallError::MissingData(APPCAST_GAP.into()));
    }
    Ok((manifest_url, format, target))
}

/// How the downloaded file is installed, decided before downloading it.
enum Package {
    WindowsInstaller { exe_installer: Option<ExeInstaller>, publishers: &'static [&'static str] },
    WindowsZip { portable: Portable, publishers: &'static [&'static str] },
    Dmg { team_id: &'static str, bundle_id: &'static str },
    MacZip { team_id: &'static str, bundle_id: &'static str },
}

fn package(target: &Target, file_name: &str, slug: &str) -> Result<Package, InstallError> {
    let name = file_name.to_ascii_lowercase();
    match *target {
        Target::Windows { release, publishers } if name.ends_with(".zip") => {
            let portable = release.portable.ok_or_else(|| {
                InstallError::MissingData(format!("install folder and program of the {slug} zip"))
            })?;
            Ok(Package::WindowsZip { portable, publishers })
        }
        Target::Windows { release, publishers } => {
            if name.ends_with(".exe") && release.exe_installer.is_none() {
                return Err(InstallError::MissingData(SILENT_SWITCH_GAP.into()));
            }
            Ok(Package::WindowsInstaller { exe_installer: release.exe_installer, publishers })
        }
        Target::Mac { team_id, bundle_id } if name.ends_with(".dmg") => Ok(Package::Dmg { team_id, bundle_id }),
        Target::Mac { team_id, bundle_id } if name.ends_with(".zip") => Ok(Package::MacZip { team_id, bundle_id }),
        Target::Mac { .. } => Err(InstallError::Unsupported(format!(
            "{file_name}: a .pkg needs root rights; only .dmg and .zip are installed"
        ))),
    }
}

/// Fetches a release manifest from the compiled table over HTTPS.
fn fetch_manifest(system: &dyn System, manifest_url: &str) -> Result<(Url, String), InstallError> {
    let url = Url::parse(manifest_url).map_err(|error| InstallError::BadUrl(format!("{manifest_url}: {error}")))?;
    if url.scheme() != "https" {
        return Err(InstallError::BadUrl(format!("{url}: only https is allowed")));
    }
    let text = system
        .fetch_text(&url, MAX_MANIFEST_BYTES)
        .map_err(|error| InstallError::Download(format!("{url}: {error}")))?;
    Ok((url, text))
}

fn install(
    product: &Product,
    os: Os,
    arch: Arch,
    system: &dyn System,
    control: &Control,
    report: &mut dyn FnMut(Progress),
) -> Result<(), InstallError> {
    let (manifest_url, format, target) = plan(product, os)?;
    let (manifest_url, text) = fetch_manifest(system, manifest_url)?;
    let asset = parse_manifest(&text, format, os, arch, &manifest_url)?;
    let package = package(&target, &asset.file_name, product.slug)?;
    let work = tempfile::Builder::new()
        .prefix("novalauncher-")
        .tempdir_in(system.temp_root())
        .map_err(|error| InstallError::Install(format!("could not create a temp folder: {error}")))?;
    let result = download_and_install(&asset, package, work.path(), system, control, report);
    let work_path = work.path().to_path_buf();
    if let Err(error) = work.close() {
        eprintln!("novalauncher: could not remove {}: {error}", work_path.display());
    }
    result
}

fn download_and_install(
    asset: &Asset,
    package: Package,
    work: &Path,
    system: &dyn System,
    control: &Control,
    report: &mut dyn FnMut(Progress),
) -> Result<(), InstallError> {
    let file = work.join(&asset.file_name);
    download(system, &asset.url, &file, control, report)?;
    report(Progress::Verifying);
    verify_hash(&file, &asset.hash).inspect_err(|_| discard(&file))?;
    match package {
        Package::WindowsInstaller { exe_installer, publishers } => {
            system.verify_authenticode(&file, publishers).map_err(|error| {
                discard(&file);
                InstallError::Signature(error)
            })?;
            let (program, args) = installer_command(exe_installer, &file, &system.system32())?;
            control.start_installing(report)?;
            system.run(&program, &args).map_err(|error| InstallError::Install(format!("{}: {error}", asset.file_name)))
        }
        Package::WindowsZip { portable, publishers } => {
            let dir = extract_zip(system, &file, work)?;
            let exe = dir.join(portable.exe);
            if !exe.is_file() {
                return Err(InstallError::Install(format!("{} has no {} at its top", asset.file_name, portable.exe)));
            }
            system.verify_authenticode(&exe, publishers).map_err(InstallError::Signature)?;
            control.start_installing(report)?;
            let programs = system.programs_dir().map_err(InstallError::Install)?;
            install_folder(&dir, &programs, OsStr::new(portable.folder))
        }
        Package::Dmg { team_id, bundle_id } => {
            install_from_dmg(system, &file, work, team_id, bundle_id, control, report)
        }
        Package::MacZip { team_id, bundle_id } => {
            let dir = extract_zip(system, &file, work)?;
            install_app_from(system, &dir, team_id, bundle_id, control, report)
        }
    }
}

/// The download speed is measured over at least this long.
const SPEED_WINDOW: Duration = Duration::from_secs(1);
/// A downloading event is sent at least this often, even when the whole
/// percent has not changed (or is not known).
const EVENT_INTERVAL: Duration = Duration::from_millis(500);

/// Bytes per second over windows of at least [`SPEED_WINDOW`].
struct SpeedMeter {
    since: Instant,
    since_bytes: u64,
    speed: Option<u64>,
}

impl SpeedMeter {
    fn new(now: Instant, done: u64) -> SpeedMeter {
        SpeedMeter { since: now, since_bytes: done, speed: None }
    }

    /// The speed of the last full window; `None` before the first one.
    fn sample(&mut self, now: Instant, done: u64) -> Option<u64> {
        let elapsed = now.saturating_duration_since(self.since);
        if elapsed >= SPEED_WINDOW {
            let bytes = u128::from(done.saturating_sub(self.since_bytes));
            self.speed = u64::try_from(bytes * 1000 / elapsed.as_millis()).ok();
            self.since = now;
            self.since_bytes = done;
        }
        self.speed
    }
}

/// Downloads with an event each time the whole percent changes, and at least
/// every [`EVENT_INTERVAL`]. Each chunk is a pause and cancel checkpoint.
fn download(
    system: &dyn System,
    url: &Url,
    file: &Path,
    control: &Control,
    report: &mut dyn FnMut(Progress),
) -> Result<(), InstallError> {
    let mut meter = SpeedMeter::new(system.now(), 0);
    let mut last: Option<(Option<u8>, Instant)> = None;
    let mut stopped = None;
    let mut on_progress = |done: u64, total: Option<u64>| {
        match control.checkpoint(report) {
            Err(error) => {
                stopped = Some(error);
                return ControlFlow::Break(());
            }
            // Time spent paused is not download time, and the UI is told
            // the download goes on.
            Ok(true) => {
                meter = SpeedMeter::new(system.now(), done);
                last = None;
            }
            Ok(false) => {}
        }
        let now = system.now();
        let bytes_per_second = meter.sample(now, done);
        let percent = total.filter(|&total| total > 0).map(|total| (done.min(total) * 100 / total) as u8);
        let due = last.is_none_or(|(sent, at)| sent != percent || now.saturating_duration_since(at) >= EVENT_INTERVAL);
        if due {
            last = Some((percent, now));
            report(Progress::Downloading { percent, downloaded: done, total, bytes_per_second });
        }
        ControlFlow::Continue(())
    };
    let result = system.download(url, file, MAX_DOWNLOAD_BYTES, &mut on_progress);
    if let Some(error) = stopped {
        return Err(error);
    }
    result.map_err(|error| InstallError::Download(format!("{url}: {error}")))
}

/// Deletes a download that failed a check. The temp folder goes too, later.
fn discard(file: &Path) {
    if let Err(error) = fs::remove_file(file) {
        eprintln!("novalauncher: could not delete {}: {error}", file.display());
    }
}

/// Checks every entry name, then extracts into `<work>/extract`.
fn extract_zip(system: &dyn System, zip: &Path, work: &Path) -> Result<PathBuf, InstallError> {
    let entries =
        system.list_zip(zip).map_err(|error| InstallError::Install(format!("could not read the zip: {error}")))?;
    if let Some(entry) = entries.iter().find(|entry| !is_safe_archive_entry(entry)) {
        return Err(InstallError::Install(format!("the zip has an entry outside its folder: {entry:?}")));
    }
    let dir = work.join("extract");
    fs::create_dir(&dir).map_err(|error| InstallError::Install(format!("could not create {}: {error}", dir.display())))?;
    system
        .extract_zip(zip, &dir)
        .map_err(|error| InstallError::Install(format!("could not extract the zip: {error}")))?;
    Ok(dir)
}

/// Copies the extracted zip into a hidden staging folder next to the install
/// folder, then swaps it in with `replace`. A failure at any step leaves the
/// installed copy as it was (for example while the app runs and its folder
/// cannot be moved), and files the new version dropped do not linger.
fn install_folder(from: &Path, programs: &Path, folder: &OsStr) -> Result<(), InstallError> {
    let staging = programs.join(hidden(folder, "novalauncher-new"));
    let dest = programs.join(folder);
    let placed = fs::create_dir_all(programs)
        .and_then(|()| remove_if_present(&staging))
        .and_then(|()| copy_tree(from, &staging))
        .and_then(|()| replace(&staging, &dest, &programs.join(hidden(folder, "novalauncher-old"))));
    if let Err(error) = placed {
        if let Err(cleanup) = remove_if_present(&staging) {
            eprintln!("novalauncher: could not remove {}: {cleanup}", staging.display());
        }
        return Err(InstallError::Install(format!("could not install into {}: {error}", dest.display())));
    }
    Ok(())
}

/// Copies files and folders; refuses links, which a portable app has no use for.
fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), &target)?;
        } else {
            return Err(std::io::Error::other(format!("{} is a link", entry.path().display())));
        }
    }
    Ok(())
}

/// Mounts the image inside the install's temp folder, installs its app, and
/// always detaches it again.
fn install_from_dmg(
    system: &dyn System,
    dmg: &Path,
    work: &Path,
    team_id: &str,
    bundle_id: &str,
    control: &Control,
    report: &mut dyn FnMut(Progress),
) -> Result<(), InstallError> {
    let folder_error = |error: std::io::Error| InstallError::Install(format!("could not prepare the mount folder: {error}"));
    let mount_root = work.join("mount");
    fs::create_dir(&mount_root).map_err(folder_error)?;
    // Canonical, as hdiutil reports /private/var/… for the /var/… temp folder.
    let mount_root = fs::canonicalize(&mount_root).map_err(folder_error)?;
    let mount = match system.attach_dmg(dmg, &mount_root) {
        Ok(mount) => mount,
        Err(error) => {
            // hdiutil may have mounted the image and still failed (for
            // example, output with no mount point). Anything under
            // `mount_root` is ours: detach it so the temp folder can go.
            for entry in fs::read_dir(&mount_root).into_iter().flatten().flatten() {
                if let Err(detach) = system.detach_dmg(&entry.path()) {
                    eprintln!("novalauncher: could not detach {}: {detach}", entry.path().display());
                }
            }
            return Err(InstallError::Install(format!("could not open the disk image: {error}")));
        }
    };
    let inside = fs::canonicalize(&mount).is_ok_and(|mount| mount.starts_with(&mount_root));
    let result = if inside {
        install_app_from(system, &mount, team_id, bundle_id, control, report)
    } else {
        Err(InstallError::Install(format!("the disk image was mounted outside its folder: {}", mount.display())))
    };
    if let Err(error) = system.detach_dmg(&mount) {
        eprintln!("novalauncher: could not detach {}: {error}", mount.display());
    }
    result
}

/// Installs the one `.app` at the top of `root` into the first writable
/// Applications folder.
fn install_app_from(
    system: &dyn System,
    root: &Path,
    team_id: &str,
    bundle_id: &str,
    control: &Control,
    report: &mut dyn FnMut(Progress),
) -> Result<(), InstallError> {
    let app = single_app(root)?;
    let name = app.file_name().unwrap_or_default().to_owned();
    control.start_installing(report)?;
    let mut refused = Vec::new();
    for dir in system.mac_app_dirs() {
        match place_app(system, &app, &dir, &name, team_id, bundle_id) {
            Ok(()) => return Ok(()),
            Err(Placement::NotWritable(error)) => refused.push(format!("{}: {error}", dir.display())),
            Err(Placement::Failed(error)) => return Err(error),
        }
    }
    Err(InstallError::Install(format!("no Applications folder is writable ({})", refused.join("; "))))
}

fn single_app(root: &Path) -> Result<PathBuf, InstallError> {
    let read_error = |error: std::io::Error| InstallError::Install(format!("could not read {}: {error}", root.display()));
    let mut apps = Vec::new();
    for entry in fs::read_dir(root).map_err(read_error)? {
        let entry = entry.map_err(read_error)?;
        let is_app = entry.file_name().to_string_lossy().to_ascii_lowercase().ends_with(".app");
        // symlink_metadata: a link named *.app is not an app bundle.
        if is_app && fs::symlink_metadata(entry.path()).is_ok_and(|meta| meta.is_dir()) {
            apps.push(entry.path());
        }
    }
    match <[PathBuf; 1]>::try_from(apps) {
        Ok([app]) => Ok(app),
        Err(apps) => Err(InstallError::Install(format!("expected one .app in the download, found {}", apps.len()))),
    }
}

enum Placement {
    /// This Applications folder cannot be written; try the next one.
    NotWritable(String),
    Failed(InstallError),
}

/// Copies the app into a hidden staging folder next to its destination,
/// checks the signature of that copy, then renames it into place, so what is
/// checked is what lands.
///
/// Quarantine: the launcher does NOT add `com.apple.quarantine` to its
/// downloads or to the installed app (NOV-070 left this open). Reason: the
/// engine already runs the checks Gatekeeper would run on first launch —
/// `codesign --verify --deep --strict`, a pinned Team ID and bundle id, and
/// `spctl --assess --type execute` (Gatekeeper's notarization policy) — on
/// the exact bundle that is installed, and refuses the install otherwise.
/// Adding quarantine would only add a "downloaded from the Internet" dialog
/// for an app the launcher has verified. XProtect and the per-launch check
/// of notarized apps (macOS 13+) still run.
fn place_app(
    system: &dyn System,
    app: &Path,
    dir: &Path,
    name: &OsStr,
    team_id: &str,
    bundle_id: &str,
) -> Result<(), Placement> {
    let not_writable = |error: std::io::Error| Placement::NotWritable(error.to_string());
    fs::create_dir_all(dir).map_err(not_writable)?;
    let staging = dir.join(hidden(name, "novalauncher-new"));
    remove_if_present(&staging).map_err(not_writable)?;
    fs::create_dir(&staging).map_err(not_writable)?;
    let checked = system
        .copy_app(app, &staging)
        .map_err(|error| InstallError::Install(format!("could not copy the app: {error}")))
        .and_then(|()| system.verify_app(&staging, team_id, bundle_id).map_err(InstallError::Signature));
    let placed = checked.and_then(|()| {
        replace(&staging, &dir.join(name), &dir.join(hidden(name, "novalauncher-old"))).map_err(|error| {
            InstallError::Install(format!("could not move the app into {}: {error}", dir.display()))
        })
    });
    if placed.is_err() {
        if let Err(error) = remove_if_present(&staging) {
            eprintln!("novalauncher: could not remove {}: {error}", staging.display());
        }
    }
    placed.map_err(Placement::Failed)
}

fn hidden(name: &OsStr, tag: &str) -> OsString {
    let mut hidden = OsString::from(".");
    hidden.push(name);
    hidden.push(".");
    hidden.push(tag);
    hidden
}

/// Moves `staging` to `dest`; an app already at `dest` is set aside first
/// and restored if the move fails.
fn replace(staging: &Path, dest: &Path, old: &Path) -> std::io::Result<()> {
    if fs::symlink_metadata(dest).is_err() {
        return fs::rename(staging, dest);
    }
    remove_if_present(old)?;
    fs::rename(dest, old)?;
    if let Err(error) = fs::rename(staging, dest) {
        if let Err(restore) = fs::rename(old, dest) {
            eprintln!("novalauncher: could not restore {}: {restore}", dest.display());
        }
        return Err(error);
    }
    if let Err(error) = fs::remove_dir_all(old) {
        eprintln!("novalauncher: could not remove the previous app {}: {error}", old.display());
    }
    Ok(())
}

fn remove_if_present(path: &Path) -> std::io::Result<()> {
    match fs::remove_dir_all(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}
