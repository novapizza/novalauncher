//! Launcher self-update (NOV-161): NovaLauncher updating itself, not the Nova
//! apps (that is the install engine, `install/`, and the NOV-096 setting).
//!
//! Built on `tauri-plugin-updater`, as NovaQuire is (NOV-160): the plugin
//! reads a signed static feed (`latest.json`, README "Launcher self-update"),
//! checks the package's minisign signature against the public key compiled in,
//! and installs it (the NSIS installer on Windows, the `.app.tar.gz` bundle on
//! macOS). The webview never gets the plugin's own commands or permissions; it
//! goes through the commands below.
//!
//! # Where the feed comes from
//!
//! The feed URL and the public key are read at build time from
//! `NOVALAUNCHER_UPDATE_FEED_URL` and `NOVALAUNCHER_UPDATER_PUBKEY`. Neither
//! is in the repository. A build without them (every development build) has
//! no feed: it reports `unconfigured` and never checks.
//!
//! # Contract with the UI
//!
//! - `invoke('launcher_update_state')` resolves to the current state.
//! - `invoke('check_launcher_update')` checks the feed and resolves to the new
//!   state. It never rejects: an offline or unreachable feed ends in `error`.
//!   A check asked while one, a download or an install runs is not started.
//! - `invoke('download_launcher_update')` downloads and verifies the update
//!   the last check found. Rejects with a message.
//! - `invoke('install_launcher_update')` installs it (downloading it first if
//!   needed) and restarts into the new version. Refused while a Nova app
//!   installs. Rejects with a message; on success it does not return.
//! - Event `launcher-update` ([`STATE_EVENT`]) carries each new state.
//!
//! State payload: `{ state, currentVersion, ... }`, `state` being
//! `unconfigured`, `idle`, `checking`, `upToDate`, `available` (`version`,
//! `notes`), `downloading` (`version`, `percent`, `downloadedBytes`,
//! `totalBytes`), `ready` (`version`), `installing` (`version`) or `error`
//! (`message`).

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use semver::Version;
use serde_json::json;

#[cfg(test)]
mod tests;

/// Name of the state event sent to the UI.
pub const STATE_EVENT: &str = "launcher-update";

/// How long a check of the feed may take before it ends in `error`.
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// Same limit as the install engine's downloads (install/mod.rs).
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(60 * 60);

/// Where this build looks for updates, and the key their packages must be
/// signed with.
#[derive(Debug, PartialEq, Eq)]
pub struct FeedSettings {
    pub url: String,
    pub pubkey: String,
}

/// The feed of a build from its build-time values: none when either is
/// missing or blank, and an error for a feed URL that is not HTTPS.
pub fn feed_settings(url: Option<&str>, pubkey: Option<&str>) -> Result<Option<FeedSettings>, String> {
    let url = url.map(str::trim).filter(|url| !url.is_empty());
    let pubkey = pubkey.map(str::trim).filter(|key| !key.is_empty());
    let (Some(url), Some(pubkey)) = (url, pubkey) else {
        return Ok(None);
    };
    if !url.starts_with("https://") {
        return Err(format!("the launcher update feed must be an https URL, not {url}"));
    }
    Ok(Some(FeedSettings { url: url.to_owned(), pubkey: pubkey.to_owned() }))
}

/// The feed compiled into this build (see the module docs).
pub fn built_in_feed() -> Result<Option<FeedSettings>, String> {
    feed_settings(option_env!("NOVALAUNCHER_UPDATE_FEED_URL"), option_env!("NOVALAUNCHER_UPDATER_PUBKEY"))
}

/// The plugin's `plugins.updater` configuration for `feed`. It is added to
/// the app's configuration at start, as `tauri.conf.json` carries none.
pub fn plugin_config(feed: &FeedSettings) -> serde_json::Value {
    json!({ "endpoints": [feed.url], "pubkey": feed.pubkey })
}

/// Whether the feed's version is an update of the running one. Build metadata
/// is ignored, as semver says, so a rebuild of the same version is not one.
pub fn is_newer(current: &Version, remote: &Version) -> bool {
    // semver's order already puts a pre-release before its release.
    let without_build = |v: &Version| Version { build: semver::BuildMetadata::EMPTY, ..v.clone() };
    without_build(remote) > without_build(current)
}

/// The `.app` bundle a macOS executable runs from (`<bundle>/Contents/MacOS/<exe>`),
/// or none. The updater installs over the folder holding the executable
/// unless it is in such a bundle, so a bare binary (as `npm run build`
/// makes) must never install: it would replace the folder it sits in.
pub fn mac_bundle_of(exe: &std::path::Path) -> Option<std::path::PathBuf> {
    use std::ffi::OsStr;
    let macos = exe.parent().filter(|dir| dir.file_name() == Some(OsStr::new("MacOS")))?;
    let contents = macos.parent().filter(|dir| dir.file_name() == Some(OsStr::new("Contents")))?;
    let bundle = contents.parent().filter(|dir| dir.extension() == Some(OsStr::new("app")))?;
    Some(bundle.to_path_buf())
}

/// The system the launcher runs on, as far as updating in place goes: only
/// macOS replaces the running bundle where it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Platform {
    MacOs,
    Other,
}

impl Platform {
    pub fn current() -> Self {
        if cfg!(target_os = "macos") {
            Platform::MacOs
        } else {
            Platform::Other
        }
    }
}

pub const NOT_AN_APP_BUNDLE: &str = "NovaLauncher is not running from an .app bundle, so it cannot update itself";

/// Shown instead of the updater's "Read-only file system (os error 30)"
/// (NOV-194). Moving the app is the only fix: from inside the copy, where the
/// user's real NovaLauncher.app is cannot be known.
pub const MOVE_TO_APPLICATIONS: &str = "NovaLauncher is running from a read-only location (the disk image, or a \
temporary copy macOS makes of apps opened from Downloads), so it cannot update itself. To update: \
1. Quit NovaLauncher. 2. In Finder, drag NovaLauncher.app into the Applications folder. \
3. Open NovaLauncher from Applications. 4. In Settings, choose Check for updates.";

/// The folder Gatekeeper's App Translocation runs quarantined apps from
/// (`/private/var/folders/.../T/AppTranslocation/<id>/d/<name>.app`).
const APP_TRANSLOCATION: &str = "AppTranslocation";

/// Why the copy of NovaLauncher at `exe` cannot update itself in place, or
/// none when it can. macOS replaces the bundle where it is, writing a backup
/// folder next to it, so a bundle that Gatekeeper translocated or that sits
/// on a read-only volume (`on_read_only_volume`, asked about the bundle's
/// folder) would fail with os error 30. Other systems run an installer.
pub fn self_update_blocker(
    platform: Platform,
    exe: &std::path::Path,
    on_read_only_volume: impl FnOnce(&std::path::Path) -> bool,
) -> Option<&'static str> {
    if platform != Platform::MacOs {
        return None;
    }
    let Some(bundle) = mac_bundle_of(exe) else {
        return Some(NOT_AN_APP_BUNDLE);
    };
    if bundle.components().any(|part| part.as_os_str() == APP_TRANSLOCATION) {
        return Some(MOVE_TO_APPLICATIONS);
    }
    let folder = bundle.parent().unwrap_or(&bundle);
    on_read_only_volume(folder).then_some(MOVE_TO_APPLICATIONS)
}

/// Whether `dir` is on a read-only volume: creating a folder in it fails with
/// os error 30, as the updater's own backup folder would. Any other failure
/// (no permission, which the updater handles, or a missing folder) is not.
pub fn on_read_only_volume(dir: &std::path::Path) -> bool {
    // The probe folder is removed when dropped.
    match tempfile::Builder::new().prefix(".novalauncher-write-test").tempdir_in(dir) {
        Ok(_probe) => false,
        Err(error) => error.kind() == std::io::ErrorKind::ReadOnlyFilesystem,
    }
}

/// An update found by a check: the plugin's `Update`, or a fake in tests.
pub trait Offer: Clone {
    fn version(&self) -> &str;
    fn notes(&self) -> Option<&str>;
}

impl Offer for tauri_plugin_updater::Update {
    fn version(&self) -> &str {
        &self.version
    }
    fn notes(&self) -> Option<&str> {
        self.body.as_deref()
    }
}

/// What the UI is told (see the module docs for the payload).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    /// This build has no feed.
    Unconfigured,
    /// Not checked yet.
    Idle,
    Checking,
    UpToDate,
    Available { version: String, notes: Option<String> },
    Downloading { version: String, downloaded: u64, total: Option<u64> },
    /// Downloaded and verified; installs when asked.
    Ready { version: String },
    Installing { version: String },
    Error { message: String },
}

impl State {
    pub fn payload(&self, current_version: &str) -> serde_json::Value {
        let mut payload = match self {
            State::Unconfigured => json!({ "state": "unconfigured" }),
            State::Idle => json!({ "state": "idle" }),
            State::Checking => json!({ "state": "checking" }),
            State::UpToDate => json!({ "state": "upToDate" }),
            State::Available { version, notes } => json!({ "state": "available", "version": version, "notes": notes }),
            State::Downloading { version, downloaded, total } => json!({
                "state": "downloading",
                "version": version,
                "percent": percent(*downloaded, *total),
                "downloadedBytes": downloaded,
                "totalBytes": total,
            }),
            State::Ready { version } => json!({ "state": "ready", "version": version }),
            State::Installing { version } => json!({ "state": "installing", "version": version }),
            State::Error { message } => json!({ "state": "error", "message": message }),
        };
        payload["currentVersion"] = json!(current_version);
        payload
    }

    fn busy(&self) -> bool {
        matches!(self, State::Checking | State::Downloading { .. } | State::Installing { .. })
    }
}

/// Whole percent of a download, at most 100; none without a size.
fn percent(downloaded: u64, total: Option<u64>) -> Option<u64> {
    total.filter(|&total| total > 0).map(|total| (downloaded.saturating_mul(100) / total).min(100))
}

const MIB: u64 = 1024 * 1024;
const NO_FEED: &str = "This build of NovaLauncher has no update feed.";
const NOTHING_FOUND: &str = "No launcher update to install. Check for updates first.";
/// How the updater's error names EROFS on macOS. The whole text, as Windows
/// uses os error 30 for a read fault.
const READ_ONLY_OS_ERROR: &str = "Read-only file system (os error 30)";

/// The self-update state, and the update the last check found. Pure: the
/// commands below drive it and do the network and install work.
pub struct Machine<P: Offer> {
    state: State,
    /// Found by the last check, so a download or install needs no new check.
    pending: Option<P>,
    /// The verified package of `pending`, once downloaded.
    bytes: Option<Vec<u8>>,
}

impl<P: Offer> Machine<P> {
    pub fn new(configured: bool) -> Self {
        let state = if configured { State::Idle } else { State::Unconfigured };
        Self { state, pending: None, bytes: None }
    }

    pub fn state(&self) -> &State {
        &self.state
    }

    /// Starts a check; false (nothing started) without a feed or while a
    /// check, download or install runs.
    pub fn begin_check(&mut self) -> bool {
        if self.state == State::Unconfigured || self.state.busy() {
            return false;
        }
        self.state = State::Checking;
        true
    }

    /// Ends a check. A download is kept while its version is still the one
    /// found; a failed check keeps what an earlier one found.
    pub fn finish_check(&mut self, found: Result<Option<P>, String>) {
        match found {
            Err(error) => {
                self.state = State::Error { message: format!("Could not check for launcher updates: {error}") };
            }
            Ok(None) => {
                self.pending = None;
                self.bytes = None;
                self.state = State::UpToDate;
            }
            Ok(Some(offer)) => {
                let same = self.pending.as_ref().is_some_and(|p| p.version() == offer.version());
                if !same {
                    self.bytes = None;
                }
                self.state = match self.bytes {
                    Some(_) => State::Ready { version: offer.version().to_owned() },
                    None => State::Available {
                        version: offer.version().to_owned(),
                        notes: offer.notes().map(str::to_owned),
                    },
                };
                self.pending = Some(offer);
            }
        }
    }

    fn ready_to_act(&self) -> Result<&P, String> {
        if self.state == State::Unconfigured {
            return Err(NO_FEED.into());
        }
        if self.state.busy() {
            return Err("A launcher update check, download or install is already running.".into());
        }
        self.pending.as_ref().ok_or_else(|| NOTHING_FOUND.into())
    }

    /// Starts downloading the update found; none when it is already
    /// downloaded, and then the state is ready again (after a failed
    /// recheck or install, which keep the package).
    pub fn begin_download(&mut self) -> Result<Option<P>, String> {
        let offer = self.ready_to_act()?.clone();
        if self.bytes.is_some() {
            self.state = State::Ready { version: offer.version().to_owned() };
            return Ok(None);
        }
        self.state = State::Downloading { version: offer.version().to_owned(), downloaded: 0, total: None };
        Ok(Some(offer))
    }

    /// Counts a downloaded chunk. True when the UI should be told: when the
    /// whole percent changed, or, without a size, at each MiB.
    pub fn progress(&mut self, chunk: u64, size: Option<u64>) -> bool {
        let State::Downloading { downloaded, total, .. } = &mut self.state else {
            return false;
        };
        let before = *downloaded;
        *downloaded += chunk;
        *total = size;
        match size {
            Some(_) => percent(before, size) != percent(*downloaded, size),
            None => before / MIB != *downloaded / MIB,
        }
    }

    /// Ends a download of `version`. A failure is kept as the error state and
    /// returned; the update stays found, so it can be downloaded again.
    pub fn finish_download(&mut self, version: &str, result: Result<Vec<u8>, String>) -> Result<(), String> {
        match result {
            Ok(bytes) => {
                self.bytes = Some(bytes);
                self.state = State::Ready { version: version.to_owned() };
                Ok(())
            }
            Err(error) => {
                let message = format!("Could not download the launcher update: {error}");
                self.state = State::Error { message: message.clone() };
                Err(message)
            }
        }
    }

    /// Hands out the update (and its package, when downloaded) to install.
    /// Refused while a Nova app installs: installing quits the launcher.
    pub fn begin_install(&mut self, products_installing: bool) -> Result<(P, Option<Vec<u8>>), String> {
        let offer = self.ready_to_act()?.clone();
        if products_installing {
            return Err("A Nova app is installing. Install the launcher update once it has finished.".into());
        }
        self.state = State::Installing { version: offer.version().to_owned() };
        self.pending = None;
        Ok((offer, self.bytes.take()))
    }

    /// Takes back an update whose install failed, so it can be tried again.
    /// A read-only volume the check did not catch gets the steps, not the
    /// os error.
    pub fn install_failed(&mut self, offer: P, bytes: Option<Vec<u8>>, error: String) -> String {
        let reason = if error.contains(READ_ONLY_OS_ERROR) { MOVE_TO_APPLICATIONS } else { &error };
        let message = format!("Could not install the launcher update: {reason}");
        self.pending = Some(offer);
        self.bytes = bytes;
        self.state = State::Error { message: message.clone() };
        message
    }
}

/// The self-update state of the running app (managed by Tauri).
pub struct SelfUpdate(Mutex<Machine<tauri_plugin_updater::Update>>);

impl SelfUpdate {
    pub fn new(configured: bool) -> Self {
        Self(Mutex::new(Machine::new(configured)))
    }

    fn lock(&self) -> MutexGuard<'_, Machine<tauri_plugin_updater::Update>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn current_version(app: &tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

fn payload(app: &tauri::AppHandle, updates: &SelfUpdate) -> serde_json::Value {
    updates.lock().state().payload(&current_version(app))
}

/// Sends the current state to the UI.
fn announce(app: &tauri::AppHandle, updates: &SelfUpdate) {
    use tauri::Emitter;
    if let Err(error) = app.emit(STATE_EVENT, payload(app, updates)) {
        eprintln!("novalauncher: could not send the launcher update state: {error}");
    }
}

/// Asks the feed for a newer launcher. Any failure (offline, feed
/// unreachable or invalid, no package for this OS, not running from an
/// installed app) is returned as text.
async fn find_update(app: &tauri::AppHandle) -> Result<Option<tauri_plugin_updater::Update>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let exe = std::env::current_exe().map_err(|error| format!("could not find the running app: {error}"))?;
    if let Some(reason) = self_update_blocker(Platform::current(), &exe, on_read_only_volume) {
        eprintln!("novalauncher: cannot update the launcher in place at {}", exe.display());
        return Err(reason.into());
    }
    let updater = app
        .updater_builder()
        .version_comparator(|current, release| is_newer(&current, &release.version))
        .timeout(CHECK_TIMEOUT)
        .build()
        .map_err(|error| error.to_string())?;
    let mut update = updater.check().await.map_err(|error| error.to_string())?;
    if let Some(update) = &mut update {
        // The check's short timeout would cut a large download short.
        update.timeout = Some(DOWNLOAD_TIMEOUT);
    }
    Ok(update)
}

#[tauri::command]
pub fn launcher_update_state(app: tauri::AppHandle, updates: tauri::State<'_, SelfUpdate>) -> serde_json::Value {
    payload(&app, &updates)
}

#[tauri::command]
pub async fn check_launcher_update(
    app: tauri::AppHandle,
    updates: tauri::State<'_, SelfUpdate>,
) -> Result<serde_json::Value, String> {
    if !updates.lock().begin_check() {
        return Ok(payload(&app, &updates));
    }
    announce(&app, &updates);
    let found = find_update(&app).await;
    if let Err(error) = &found {
        eprintln!("novalauncher: launcher update check failed: {error}");
    }
    updates.lock().finish_check(found);
    announce(&app, &updates);
    Ok(payload(&app, &updates))
}

#[tauri::command]
pub async fn download_launcher_update(app: tauri::AppHandle, updates: tauri::State<'_, SelfUpdate>) -> Result<(), String> {
    let Some(update) = updates.lock().begin_download()? else {
        // Already downloaded: tell the UI it is ready again.
        announce(&app, &updates);
        return Ok(());
    };
    announce(&app, &updates);
    let result = update
        .download(
            |chunk, total| {
                if updates.lock().progress(chunk as u64, total) {
                    announce(&app, &updates);
                }
            },
            || {},
        )
        .await
        .map_err(|error| error.to_string());
    let result = updates.lock().finish_download(&update.version, result);
    announce(&app, &updates);
    result
}

#[tauri::command]
pub async fn install_launcher_update(app: tauri::AppHandle, updates: tauri::State<'_, SelfUpdate>) -> Result<(), String> {
    let (update, bytes) = updates.lock().begin_install(crate::install::any_running())?;
    announce(&app, &updates);
    // On Windows both start the installer and end this process; the
    // installer starts the new version. The package is verified first.
    let result = match &bytes {
        Some(bytes) => update.install(bytes),
        None => update.download_and_install(|_, _| {}, || {}).await,
    };
    if let Err(error) = result {
        eprintln!("novalauncher: launcher update install failed: {error}");
        let message = updates.lock().install_failed(update, bytes, error.to_string());
        announce(&app, &updates);
        return Err(message);
    }
    // macOS: the .app bundle was replaced in place, so start it again.
    #[cfg(target_os = "windows")]
    {
        app.exit(0);
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    app.restart();
}
