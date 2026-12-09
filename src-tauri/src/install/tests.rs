//! Install engine tests. The OS is replaced by `Fake`, so no test downloads,
//! runs an installer, checks a real signature or mounts a disk image.

use std::cell::{Cell, RefCell};
use std::ffi::OsString;
use std::fs;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine as _;
use ed25519_dalek::{Signer as _, SigningKey};
use reqwest::Url;
use sha2::Digest as _;

use super::github::{github_changelog, release_tags, repo_releases};
#[cfg(windows)]
use super::system::exit_result;
use super::system::{check_signer, check_signing_identity, codesign_verify_args, parse_mount_point};
use super::*;

const PUBLISHER: &str = "Nova Test Publisher";
const TEAM_ID: &str = "ABCDE12345";
const BUNDLE_ID: &str = "com.novapad.app";
const WIN_MANIFEST: &str = "https://r2.test/latest.yml";
const MAC_MANIFEST: &str = "https://r2.test/latest-mac.yml";
const JSON_MANIFEST: &str = "https://r2.test/latest/latest.json";
const APPCAST_MANIFEST: &str = "https://r2.test/latest/appcast.xml";
const PAYLOAD: &[u8] = b"installer bytes";

fn sha512_b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(sha2::Sha512::digest(bytes))
}

fn sha256_hex(bytes: &[u8]) -> String {
    sha2::Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn url(text: &str) -> Url {
    Url::parse(text).unwrap()
}

fn windows_yml(file: &str, sha512: &str) -> String {
    format!(
        "version: 1.6.18\nfiles:\n  - url: {file}\n    sha512: {sha512}\n    size: 15\npath: {file}\nsha512: {sha512}\nreleaseDate: '2026-11-26T10:00:00.000Z'\n"
    )
}

/// The shape of NovaPad's live latest-mac.yml (NOV-070): zip and dmg for both
/// architectures, every entry listed twice.
fn mac_yml(sha512: &str) -> String {
    let mut text = String::from("version: 1.6.18\nfiles:\n");
    for _ in 0..2 {
        for file in [
            "NovaPad-1.6.18-mac-x64.zip",
            "NovaPad-1.6.18-mac-arm64.zip",
            "NovaPad-x64.dmg",
            "NovaPad-arm64.dmg",
        ] {
            text.push_str(&format!("  - url: {file}\n    sha512: {sha512}\n    size: 15\n"));
        }
    }
    text.push_str(&format!("path: NovaPad-1.6.18-mac-x64.zip\nsha512: {sha512}\n"));
    text
}

fn mac_zip_yml(sha512: &str) -> String {
    format!("version: 1.6.18\nfiles:\n  - url: NovaPad-1.6.18-mac-arm64.zip\n    sha512: {sha512}\n")
}

/// The shape of NovaKey's live latest.json (NOV-066).
fn novakey_json(sha256: &str) -> String {
    format!(
        r#"{{"version":"0.3.7","windows":{{"url":"https://r2.test/v0.3.7/NovaKey-windows.zip","sha256":"{sha256}"}}}}"#
    )
}

/// Tests run in parallel and the busy guard is process-wide, so every fixture
/// product gets its own slug.
fn unique_slug() -> &'static str {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    Box::leak(format!("test-product-{n}").into_boxed_str())
}

fn windows_product(
    format: ManifestFormat,
    exe_installer: Option<ExeInstaller>,
    publishers: Option<&'static [&'static str]>,
    portable: Option<Portable>,
) -> Product {
    let manifest_url = if format == ManifestFormat::Json { JSON_MANIFEST } else { WIN_MANIFEST };
    Product {
        slug: unique_slug(),
        windows: Some(WindowsRelease { manifest_url, format, exe_installer, publishers, portable }),
        mac: None,
    }
}

fn nsis_product() -> Product {
    windows_product(ManifestFormat::Yaml, Some(ExeInstaller::Nsis), Some(&[PUBLISHER]), None)
}

fn portable_product() -> Product {
    windows_product(
        ManifestFormat::Json,
        None,
        Some(&[PUBLISHER]),
        Some(Portable { folder: "NovaKey", exe: "NovaKey.exe" }),
    )
}

fn mac_product(team_id: Option<&'static str>) -> Product {
    Product {
        slug: unique_slug(),
        windows: None,
        mac: Some(MacRelease {
            manifest_url: MAC_MANIFEST,
            format: ManifestFormat::Yaml,
            bundle_id: BUNDLE_ID,
            team_id,
            sparkle_key: None,
        }),
    }
}

/// A test Sparkle key pair; the real private key never leaves the app repos' CI.
fn sparkle_signing_key() -> SigningKey {
    SigningKey::from_bytes(&[7u8; 32])
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// The base64 public half of [`sparkle_signing_key`], as `SUPublicEDKey` is written.
fn sparkle_public_key() -> &'static str {
    Box::leak(b64(sparkle_signing_key().verifying_key().as_bytes()).into_boxed_str())
}

/// `sparkle:edSignature` of `bytes`, as `generate_appcast` writes it.
fn ed_signature(bytes: &[u8]) -> String {
    b64(&sparkle_signing_key().sign(bytes).to_bytes())
}

/// One `<item>` in the shape of the live appcasts (NOV-186): both versions as
/// child elements, the signature on the enclosure.
fn appcast_item(version: &str, file: &str, length: usize, signature: Option<&str>) -> String {
    let signature = signature.map(|sig| format!(r#" sparkle:edSignature="{sig}""#)).unwrap_or_default();
    format!(
        r#"<item><title>{version}</title><pubDate>Mon, 30 Nov 2026 10:00:00 +0000</pubDate><sparkle:version>70</sparkle:version><sparkle:shortVersionString>{version}</sparkle:shortVersionString><sparkle:minimumSystemVersion>14.0</sparkle:minimumSystemVersion><enclosure url="https://r2.test/{file}" length="{length}" type="application/octet-stream"{signature}/></item>"#
    )
}

fn appcast(items: &[String]) -> String {
    format!(
        r#"<?xml version="1.0" standalone="yes"?><rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" version="2.0"><channel><title>NovaKey</title>{}</channel></rss>"#,
        items.concat()
    )
}

/// NovaKey's macOS release: a zip, signed with the test key.
fn novakey_appcast(version: &str, payload: &[u8]) -> String {
    appcast(&[appcast_item(version, "v0.6.0/NovaKey-macos.zip", payload.len(), Some(&ed_signature(payload)))])
}

fn appcast_product(sparkle_key: Option<&'static str>) -> Product {
    Product {
        slug: unique_slug(),
        windows: None,
        mac: Some(MacRelease {
            manifest_url: APPCAST_MANIFEST,
            format: ManifestFormat::Appcast,
            bundle_id: BUNDLE_ID,
            team_id: Some(TEAM_ID),
            sparkle_key,
        }),
    }
}

fn info_plist(bundle_id: &str, version: &str) -> Vec<u8> {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>{bundle_id}</string><key>CFBundleShortVersionString</key><string>{version}</string></dict></plist>"#
    )
    .into_bytes()
}

/// A fake whose appcast offers `version` and whose zip holds that version's app.
fn appcast_fake(version: &str) -> Fake {
    let mut fake = Fake::new(novakey_appcast(version, PAYLOAD));
    fake.zip_files = vec![("NovaKey.app/Contents/Info.plist".into(), info_plist(BUNDLE_ID, version))];
    fake
}

/// Stands in for the OS. It records each call, and writes the files a real
/// download, unzip or disk image would produce, under its own temp folder.
struct Fake {
    root: tempfile::TempDir,
    manifest: Result<String, String>,
    payload: Vec<u8>,
    download_error: Option<String>,
    chunks: Vec<(u64, Option<u64>)>,
    /// Milliseconds since the start at which each chunk arrives; the clock
    /// stays where it is for chunks without a time.
    chunk_times: Vec<u64>,
    clock_start: Instant,
    clock: Cell<u64>,
    authenticode: Result<(), String>,
    /// When set, the signer a trusted signature names: `verify_authenticode`
    /// then runs the real `check_signer` instead of returning `authenticode`.
    signer: Option<&'static str>,
    run_result: Result<(), RunError>,
    zip_files: Vec<(String, Vec<u8>)>,
    dmg_app: Option<&'static str>,
    /// The Info.plist of the app in the disk image.
    dmg_info_plist: Vec<u8>,
    mount_outside: bool,
    /// hdiutil mounts the image but its output names no mount point.
    mount_unreported: bool,
    app_signature: Result<(), String>,
    app_dirs: Vec<PathBuf>,
    /// GitHub API answers by URL; a URL not listed answers HTTP 404.
    github: Vec<(String, Result<Option<String>, String>)>,
    calls: RefCell<Vec<String>>,
    runs: RefCell<Vec<(PathBuf, Vec<OsString>)>>,
}

impl Fake {
    fn new(manifest: String) -> Fake {
        let root = tempfile::tempdir().unwrap();
        for dir in ["tmp", "programs", "home"] {
            fs::create_dir(root.path().join(dir)).unwrap();
        }
        let app_dirs = vec![root.path().join("Applications"), root.path().join("home").join("Applications")];
        fs::create_dir(&app_dirs[0]).unwrap();
        Fake {
            root,
            manifest: Ok(manifest),
            payload: PAYLOAD.to_vec(),
            download_error: None,
            chunks: Vec::new(),
            chunk_times: Vec::new(),
            clock_start: Instant::now(),
            clock: Cell::new(0),
            authenticode: Ok(()),
            signer: None,
            run_result: Ok(()),
            zip_files: Vec::new(),
            dmg_app: Some("NovaPad.app"),
            dmg_info_plist: b"new".to_vec(),
            mount_outside: false,
            mount_unreported: false,
            app_signature: Ok(()),
            app_dirs,
            github: Vec::new(),
            calls: RefCell::new(Vec::new()),
            runs: RefCell::new(Vec::new()),
        }
    }

    fn calls(&self) -> Vec<String> {
        self.calls.borrow().clone()
    }

    fn called(&self, name: &str) -> bool {
        self.calls().iter().any(|call| call.split(' ').next() == Some(name))
    }

    fn temp_is_empty(&self) -> bool {
        fs::read_dir(self.temp_root()).unwrap().next().is_none()
    }

    fn programs(&self) -> PathBuf {
        self.root.path().join("programs")
    }

    fn log(&self, call: String) {
        self.calls.borrow_mut().push(call);
    }
}

fn write_file(path: &Path, bytes: &[u8]) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).unwrap();
        }
    }
}

impl System for Fake {
    fn fetch_text(&self, url: &Url, _max_bytes: u64) -> Result<String, String> {
        self.log(format!("fetch {url}"));
        self.manifest.clone()
    }

    fn fetch_github(&self, url: &Url, _max_bytes: u64) -> Result<Option<String>, String> {
        self.log(format!("github {url}"));
        self.github.iter().find(|(listed, _)| listed == url.as_str()).map_or(Ok(None), |(_, answer)| answer.clone())
    }

    fn download(
        &self,
        url: &Url,
        dest: &Path,
        _max_bytes: u64,
        progress: &mut dyn FnMut(u64, Option<u64>) -> ControlFlow<()>,
    ) -> Result<(), String> {
        self.log(format!("download {url}"));
        if let Some(error) = &self.download_error {
            write_file(dest, b"partial");
            return Err(error.clone());
        }
        for (i, &(done, total)) in self.chunks.iter().enumerate() {
            if let Some(&at) = self.chunk_times.get(i) {
                self.clock.set(at);
            }
            if progress(done, total).is_break() {
                write_file(dest, b"partial");
                return Err("stopped".into());
            }
        }
        write_file(dest, &self.payload);
        Ok(())
    }

    fn now(&self) -> Instant {
        self.clock_start + Duration::from_millis(self.clock.get())
    }

    fn temp_root(&self) -> PathBuf {
        self.root.path().join("tmp")
    }

    fn list_zip(&self, _zip: &Path) -> Result<Vec<String>, String> {
        self.log("list_zip".into());
        Ok(self.zip_files.iter().map(|(name, _)| name.clone()).collect())
    }

    fn extract_zip(&self, _zip: &Path, dest: &Path) -> Result<(), String> {
        self.log("extract_zip".into());
        for (name, bytes) in &self.zip_files {
            write_file(&dest.join(name), bytes);
        }
        Ok(())
    }

    fn verify_authenticode(&self, file: &Path, publishers: &[&str]) -> Result<(), String> {
        let name = file.file_name().unwrap().to_string_lossy();
        self.log(format!("authenticode {name} {}", publishers.join(" | ")));
        match self.signer {
            Some(signer) => check_signer(Some(signer), publishers),
            None => self.authenticode.clone(),
        }
    }

    fn system32(&self) -> PathBuf {
        PathBuf::from(r"C:\Windows\System32")
    }

    fn run(&self, program: &Path, args: &[OsString]) -> Result<(), RunError> {
        self.log("run".into());
        self.runs.borrow_mut().push((program.to_path_buf(), args.to_vec()));
        self.run_result.clone()
    }

    fn programs_dir(&self) -> Result<PathBuf, String> {
        Ok(self.programs())
    }

    fn attach_dmg(&self, _dmg: &Path, mount_root: &Path) -> Result<PathBuf, String> {
        self.log("attach_dmg".into());
        let mount = if self.mount_outside {
            self.root.path().join("elsewhere")
        } else {
            mount_root.join("dmg.Ab12")
        };
        fs::create_dir_all(&mount).unwrap();
        if let Some(app) = self.dmg_app {
            write_file(&mount.join(app).join("Contents").join("Info.plist"), &self.dmg_info_plist);
        }
        if self.mount_unreported {
            return Err("hdiutil reported no mount point".into());
        }
        Ok(mount)
    }

    fn detach_dmg(&self, mount: &Path) -> Result<(), String> {
        self.log(format!("detach_dmg {}", mount.file_name().unwrap_or_default().to_string_lossy()));
        fs::remove_dir_all(mount).map_err(|error| error.to_string())
    }

    fn copy_app(&self, app: &Path, dest: &Path) -> Result<(), String> {
        self.log("copy_app".into());
        copy_dir(app, dest);
        Ok(())
    }

    fn verify_app(&self, _app: &Path, team_id: &str, bundle_id: &str) -> Result<(), String> {
        self.log(format!("verify_app {team_id} {bundle_id}"));
        self.app_signature.clone()
    }

    fn mac_app_dirs(&self) -> Vec<PathBuf> {
        self.app_dirs.clone()
    }
}

fn install_on(fake: &Fake, product: Product, os: Os, arch: Arch) -> (Result<(), InstallError>, Vec<Progress>) {
    let mut events = Vec::new();
    let result = run_install(&[product], product.slug, os, arch, fake, &mut |progress| events.push(progress));
    (result, events)
}

fn nsis_fake() -> Fake {
    Fake::new(windows_yml("NovaPad-Setup-1.6.18.exe", &sha512_b64(PAYLOAD)))
}

fn downloading(percent: Option<u8>, downloaded: u64, total: Option<u64>, bytes_per_second: Option<u64>) -> Progress {
    Progress::Downloading { percent, downloaded, total, bytes_per_second }
}

// ---- Event contract ----

#[test]
fn progress_payload_names_the_product_and_state() {
    assert_eq!(
        downloading(Some(42), 8_820_000, Some(21_000_000), None).payload("novapad"),
        serde_json::json!({
            "productId": "novapad", "state": "downloading", "percent": 42,
            "downloadedBytes": 8_820_000, "totalBytes": 21_000_000, "bytesPerSecond": null
        })
    );
    assert_eq!(
        downloading(None, 14_200_000, None, Some(4_800_000)).payload("novapad"),
        serde_json::json!({
            "productId": "novapad", "state": "downloading", "percent": null,
            "downloadedBytes": 14_200_000, "totalBytes": null, "bytesPerSecond": 4_800_000
        })
    );
    for (progress, state) in [
        (Progress::Verifying, "verifying"),
        (Progress::Installing, "installing"),
        (Progress::Paused, "paused"),
        (Progress::Cancelled, "cancelled"),
        (Progress::Done, "done"),
    ] {
        assert_eq!(progress.payload("nmtr"), serde_json::json!({"productId": "nmtr", "state": state}));
    }
    assert_eq!(
        Progress::Error("hash mismatch".into()).payload("nmtr"),
        serde_json::json!({"productId": "nmtr", "state": "error", "message": "hash mismatch"})
    );
}

// ---- Manifest parsing ----

#[test]
fn reads_the_windows_installer_and_its_sha512_from_latest_yml() {
    let sha = sha512_b64(b"x");
    let asset = parse_manifest(
        &windows_yml("NovaPad-Setup-1.6.18.exe", &sha),
        ManifestFormat::Yaml,
        Os::Windows,
        Arch::X64,
        &url(WIN_MANIFEST),
    )
    .unwrap();
    assert_eq!(asset.url, url("https://r2.test/NovaPad-Setup-1.6.18.exe"));
    assert_eq!(asset.file_name, "NovaPad-Setup-1.6.18.exe");
    assert_eq!(asset.hash, Hash::Sha512(sha2::Sha512::digest(b"x").to_vec()));
}

#[test]
fn picks_the_dmg_for_this_architecture_from_latest_mac_yml() {
    let text = mac_yml(&sha512_b64(b"x"));
    let pick = |arch| {
        parse_manifest(&text, ManifestFormat::Yaml, Os::Mac, arch, &url(MAC_MANIFEST)).unwrap().file_name
    };
    assert_eq!(pick(Arch::Arm64), "NovaPad-arm64.dmg");
    assert_eq!(pick(Arch::X64), "NovaPad-x64.dmg");
}

#[test]
fn reads_an_asset_from_a_platforms_block() {
    let sha = sha256_hex(b"x");
    let text = format!(
        "version: 0.2.2\nplatforms:\n  darwin-aarch64:\n    url: https://r2.test/NovaQuire.app.tar.gz\n    signature: abc\n  windows-x86_64:\n    url: https://r2.test/NovaQuire_0.2.2_x64-setup.exe\n    sha256: {sha}\n"
    );
    let asset = parse_manifest(&text, ManifestFormat::Yaml, Os::Windows, Arch::X64, &url(WIN_MANIFEST)).unwrap();
    assert_eq!(asset.file_name, "NovaQuire_0.2.2_x64-setup.exe");
    assert_eq!(asset.hash, Hash::Sha256(sha2::Sha256::digest(b"x").to_vec()));
}

#[test]
fn reads_the_windows_zip_and_its_sha256_from_latest_json() {
    let sha = sha256_hex(b"x");
    let asset =
        parse_manifest(&novakey_json(&sha), ManifestFormat::Json, Os::Windows, Arch::X64, &url(JSON_MANIFEST))
            .unwrap();
    assert_eq!(asset.url, url("https://r2.test/v0.3.7/NovaKey-windows.zip"));
    assert_eq!(asset.file_name, "NovaKey-windows.zip");
    assert_eq!(asset.hash, Hash::Sha256(sha2::Sha256::digest(b"x").to_vec()));
}

#[test]
fn refuses_a_manifest_entry_without_a_hash() {
    let text = "version: 1.0.0\nfiles:\n  - url: NovaPad-Setup-1.0.0.exe\n    size: 15\n";
    let result = parse_manifest(text, ManifestFormat::Yaml, Os::Windows, Arch::X64, &url(WIN_MANIFEST));
    assert!(matches!(result, Err(InstallError::MissingData(ref what)) if what.contains("hash")), "{result:?}");
}

// ---- Sparkle appcast (NOV-188) ----

fn read_appcast(text: &str) -> Result<Asset, InstallError> {
    parse_appcast(text, &url(APPCAST_MANIFEST), sparkle_public_key())
}

fn ed25519_hash(signature: &str) -> Hash {
    let decode = |text: &str| base64::engine::general_purpose::STANDARD.decode(text).unwrap();
    Hash::Ed25519 {
        public_key: decode(sparkle_public_key()).try_into().unwrap(),
        signature: decode(signature).try_into().unwrap(),
    }
}

#[test]
fn reads_the_url_length_version_and_signature_of_the_newest_appcast_item() {
    let new_sig = ed_signature(b"0.6.0 build");
    // The newest item is not listed first, so "first item" would pick the
    // wrong one; an older item without a signature is not looked at.
    let text = appcast(&[
        appcast_item("0.5.0", "NovaClipboard-0.5.0.dmg", 10, Some(&ed_signature(b"0.5.0 build"))),
        appcast_item("0.6.0", "NovaClipboard-0.6.0.dmg", 2678182, Some(&new_sig)),
        appcast_item("0.4.9", "NovaClipboard-0.4.9.dmg", 1, None),
    ]);
    let asset = read_appcast(&text).unwrap();
    assert_eq!(asset.url, url("https://r2.test/NovaClipboard-0.6.0.dmg"));
    assert_eq!(asset.file_name, "NovaClipboard-0.6.0.dmg");
    assert_eq!(asset.length, Some(2678182));
    assert_eq!(asset.version.as_deref(), Some("0.6.0"));
    assert_eq!(asset.hash, ed25519_hash(&new_sig));
}

#[test]
fn compares_appcast_versions_by_number_not_text() {
    let text = appcast(&[
        appcast_item("0.10.0", "NovaKey-0.10.0.zip", 10, Some(&ed_signature(b"a"))),
        appcast_item("0.9.0", "NovaKey-0.9.0.zip", 10, Some(&ed_signature(b"b"))),
    ]);
    assert_eq!(read_appcast(&text).unwrap().version.as_deref(), Some("0.10.0"));
}

#[test]
fn reads_the_full_archive_enclosure_and_skips_the_delta_enclosures_of_an_item() {
    // generate_appcast nests delta updates in <sparkle:deltas>, each with its
    // own <enclosure>, once earlier versions exist. Only the full archive is
    // installable, wherever the deltas block stands in the item.
    let full_sig = ed_signature(b"0.6.0 build");
    let deltas = format!(
        r#"<sparkle:deltas><enclosure url="https://r2.test/NovaKey0.6.0-0.5.0.delta" sparkle:version="70" sparkle:shortVersionString="0.6.0" sparkle:deltaFrom="69" length="5" type="application/octet-stream" sparkle:edSignature="{}"/></sparkle:deltas>"#,
        ed_signature(b"delta")
    );
    let item = appcast_item("0.6.0", "NovaKey-macos.zip", 10, Some(&full_sig));
    for (case, item) in [
        ("deltas after", item.replace("</item>", &format!("{deltas}</item>"))),
        ("deltas before", item.replace("<enclosure", &format!("{deltas}<enclosure"))),
    ] {
        let asset = read_appcast(&appcast(&[item])).unwrap_or_else(|error| panic!("{case}: {error:?}"));
        assert_eq!(asset.url, url("https://r2.test/NovaKey-macos.zip"), "{case}");
        assert_eq!(asset.length, Some(10), "{case}");
        assert_eq!(asset.hash, ed25519_hash(&full_sig), "{case}");
    }
}

#[test]
fn refuses_an_appcast_item_without_an_ed_signature() {
    let text = appcast(&[appcast_item("0.6.0", "NovaClipboard-0.6.0.dmg", 10, None)]);
    let result = read_appcast(&text);
    assert!(matches!(result, Err(InstallError::MissingData(ref what)) if what.contains("edSignature")), "{result:?}");
}

#[test]
fn refuses_an_ed_signature_that_is_not_64_bytes_of_base64() {
    for signature in ["not base64!", "YWJj", ""] {
        let text = appcast(&[appcast_item("0.6.0", "NovaClipboard-0.6.0.dmg", 10, Some(signature))]);
        let result = read_appcast(&text);
        assert!(matches!(result, Err(InstallError::Manifest(_))), "{signature:?}: {result:?}");
    }
}

#[test]
fn refuses_an_appcast_enclosure_that_is_not_https_on_the_manifest_host() {
    let sig = ed_signature(b"x");
    for file in ["https://evil.test/NovaKey-macos.zip", "http://r2.test/NovaKey-macos.zip"] {
        let item = appcast_item("0.6.0", "PLACEHOLDER", 10, Some(&sig)).replace("https://r2.test/PLACEHOLDER", file);
        let result = read_appcast(&appcast(&[item]));
        assert!(matches!(result, Err(InstallError::BadUrl(_))), "{file}: {result:?}");
    }
}

#[test]
fn refuses_an_appcast_with_a_missing_repeated_or_malformed_field() {
    let sig = ed_signature(b"x");
    let good = appcast_item("0.6.0", "NovaKey-macos.zip", 10, Some(&sig));
    let cases = [
        ("no item", appcast(&[])),
        ("no enclosure", appcast(&[good.replace(r#"<enclosure url="#, r#"<other url="#)])),
        ("two enclosures", appcast(&[good.replace("</item>", r#"<enclosure url="https://r2.test/b.zip" length="1"/></item>"#)])),
        ("no url", appcast(&[good.replace("url=", "href=")])),
        ("no length", appcast(&[good.replace("length=", "size=")])),
        ("zero length", appcast(&[good.replace(r#"length="10""#, r#"length="0""#)])),
        ("length not a number", appcast(&[good.replace(r#"length="10""#, r#"length="ten""#)])),
        ("no version", appcast(&[good.replace("shortVersionString>", "otherVersion>")])),
        ("version not plain", appcast(&[good.replace(">0.6.0<", ">0.6.0-beta<")])),
        ("version with an entity", appcast(&[good.replace(">0.6.0<", ">0.6&#46;0<")])),
        (
            "two versions",
            appcast(&[good.replace("</item>", "<sparkle:shortVersionString>9.0</sparkle:shortVersionString></item>")]),
        ),
        (
            "newest listed twice",
            appcast(&[good.clone(), appcast_item("0.6.0", "NovaKey-b.zip", 10, Some(&sig))]),
        ),
        ("not xml", "<rss><channel><item>".to_owned()),
        ("not even a tag", "{\"mac\": {}}".to_owned()),
    ];
    for (case, text) in cases {
        let result = read_appcast(&text);
        assert!(matches!(result, Err(InstallError::Manifest(_))), "{case}: {result:?}");
    }
}

#[test]
fn leaves_reading_an_appcast_to_parse_appcast_and_its_pinned_key() {
    let text = novakey_appcast("0.6.0", PAYLOAD);
    let result = parse_manifest(&text, ManifestFormat::Appcast, Os::Mac, Arch::Arm64, &url(APPCAST_MANIFEST));
    assert!(matches!(result, Err(InstallError::Unsupported(_))), "{result:?}");
}

#[test]
fn refuses_an_asset_url_that_is_not_https_on_the_manifest_host() {
    let sha = sha512_b64(b"x");
    for file in [
        "http://r2.test/NovaPad-Setup.exe",
        "https://evil.test/NovaPad-Setup.exe",
        "https://r2.test:8443/NovaPad-Setup.exe",
        "https://user:pw@r2.test/NovaPad-Setup.exe",
        "file:///C:/NovaPad-Setup.exe",
    ] {
        let result =
            parse_manifest(&windows_yml(file, &sha), ManifestFormat::Yaml, Os::Windows, Arch::X64, &url(WIN_MANIFEST));
        assert!(matches!(result, Err(InstallError::BadUrl(_))), "{file}: {result:?}");
    }
}

#[test]
fn accepts_an_absolute_https_url_on_the_manifest_host() {
    let text = windows_yml("https://r2.test/v1/NovaPad-Setup.exe", &sha512_b64(b"x"));
    let asset = parse_manifest(&text, ManifestFormat::Yaml, Os::Windows, Arch::X64, &url(WIN_MANIFEST)).unwrap();
    assert_eq!(asset.url, url("https://r2.test/v1/NovaPad-Setup.exe"));
}

#[test]
fn refuses_an_unsafe_or_unexpected_file_name() {
    let sha = sha512_b64(b"x");
    for file in [
        "Nova%20Pad.exe",
        "NovaPad%2F..%2Fx.exe",
        "NovaPad-Setup.bat",
        ".hidden.exe",
        "NovaPad-Setup.exe%00.txt",
        "a..exe",
    ] {
        let result =
            parse_manifest(&windows_yml(file, &sha), ManifestFormat::Yaml, Os::Windows, Arch::X64, &url(WIN_MANIFEST));
        assert!(matches!(result, Err(InstallError::BadFileName(_))), "{file}: {result:?}");
    }
}

#[test]
fn refuses_a_manifest_that_is_not_valid_json() {
    let result = parse_manifest("{not json", ManifestFormat::Json, Os::Windows, Arch::X64, &url(JSON_MANIFEST));
    assert!(matches!(result, Err(InstallError::Manifest(_))), "{result:?}");
}

#[test]
fn refuses_a_manifest_without_an_installer_for_this_os() {
    let text = mac_zip_yml(&sha512_b64(b"x"));
    let result = parse_manifest(&text, ManifestFormat::Yaml, Os::Windows, Arch::X64, &url(WIN_MANIFEST));
    assert!(matches!(result, Err(InstallError::Manifest(_))), "{result:?}");
}

#[test]
fn refuses_a_hash_with_the_wrong_encoding_or_length() {
    for sha in ["not base64!", "YWJj"] {
        let result = parse_manifest(
            &windows_yml("NovaPad-Setup.exe", sha),
            ManifestFormat::Yaml,
            Os::Windows,
            Arch::X64,
            &url(WIN_MANIFEST),
        );
        assert!(matches!(result, Err(InstallError::Manifest(_))), "{sha}: {result:?}");
    }
    let result =
        parse_manifest(&novakey_json("abc"), ManifestFormat::Json, Os::Windows, Arch::X64, &url(JSON_MANIFEST));
    assert!(matches!(result, Err(InstallError::Manifest(_))), "{result:?}");
}

// ---- Hash check ----

fn file_with(bytes: &[u8]) -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("download.bin");
    fs::write(&path, bytes).unwrap();
    (dir, path)
}

fn hex(text: &str) -> Vec<u8> {
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap()).collect()
}

#[test]
fn accepts_a_file_whose_hash_matches() {
    // Published test vectors for "abc" (FIPS 180-2).
    let (_dir, path) = file_with(b"abc");
    let sha256 = hex("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    let sha512 = hex("ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f");
    assert_eq!(verify_hash(&path, &Hash::Sha256(sha256)), Ok(()));
    assert_eq!(verify_hash(&path, &Hash::Sha512(sha512)), Ok(()));
}

#[test]
fn refuses_a_file_whose_hash_does_not_match() {
    let (_dir, path) = file_with(b"abd");
    let sha256 = hex("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    assert_eq!(verify_hash(&path, &Hash::Sha256(sha256)), Err(InstallError::HashMismatch));
}

#[test]
fn accepts_a_download_whose_sparkle_signature_matches() {
    let (_dir, path) = file_with(PAYLOAD);
    assert_eq!(verify_hash(&path, &ed25519_hash(&ed_signature(PAYLOAD))), Ok(()));
}

#[test]
fn refuses_a_download_whose_sparkle_signature_does_not_match() {
    let (_dir, path) = file_with(b"installer bytes, changed");
    let result = verify_hash(&path, &ed25519_hash(&ed_signature(PAYLOAD)));
    assert!(matches!(result, Err(InstallError::Signature(_))), "{result:?}");
}

#[test]
fn refuses_a_sparkle_signature_made_with_another_key() {
    let (_dir, path) = file_with(PAYLOAD);
    let other = SigningKey::from_bytes(&[9u8; 32]).sign(PAYLOAD).to_bytes();
    let result = verify_hash(&path, &ed25519_hash(&b64(&other)));
    assert!(matches!(result, Err(InstallError::Signature(_))), "{result:?}");
}

// ---- Archive entries and installer commands ----

#[test]
fn accepts_archive_entries_inside_the_extract_folder() {
    for entry in ["NovaKey.exe", "res/a.dat", "NovaPad.app/Contents/Info.plist", "dir/"] {
        assert!(is_safe_archive_entry(entry), "{entry}");
    }
}

#[test]
fn refuses_archive_entries_that_could_leave_the_extract_folder() {
    for entry in ["../evil.exe", "a/../../evil", "/etc/passwd", r"C:\evil.exe", r"a\..\..\evil", "C:evil", "", "a\0b"] {
        assert!(!is_safe_archive_entry(entry), "{entry:?}");
    }
}

#[test]
fn runs_an_nsis_installer_with_its_silent_switch() {
    let file = Path::new(r"C:\Temp\NovaPad-Setup.exe");
    assert_eq!(
        installer_command(Some(ExeInstaller::Nsis), file, Path::new(r"C:\Windows\System32")),
        Ok((file.to_path_buf(), vec![OsString::from("/S")]))
    );
}

#[test]
fn runs_an_msi_with_msiexec_quietly() {
    let file = Path::new(r"C:\Temp\NovaQuire.msi");
    let system32 = Path::new(r"C:\Windows\System32");
    assert_eq!(
        installer_command(None, file, system32),
        Ok((
            system32.join("msiexec.exe"),
            vec!["/i".into(), file.as_os_str().to_owned(), "/qn".into(), "/norestart".into()]
        ))
    );
}

#[test]
fn refuses_an_exe_whose_installer_type_is_unknown() {
    let result = installer_command(None, Path::new(r"C:\Temp\Setup.exe"), Path::new(r"C:\Windows\System32"));
    assert!(matches!(result, Err(InstallError::MissingData(ref what)) if what.contains("silent")), "{result:?}");
}

// ---- macOS tool output ----

const CODESIGN_OUTPUT: &str = "Executable=/tmp/NovaPad.app/Contents/MacOS/NovaPad\nIdentifier=com.novapad.app\nFormat=app bundle with Mach-O thin (arm64)\nTeamIdentifier=ABCDE12345\n";

#[test]
fn accepts_an_app_signed_by_the_pinned_team_with_the_expected_bundle_id() {
    assert_eq!(check_signing_identity(CODESIGN_OUTPUT, TEAM_ID, BUNDLE_ID), Ok(()));
}

#[test]
fn refuses_an_app_from_another_team_or_without_a_team() {
    assert!(check_signing_identity(CODESIGN_OUTPUT, "ZZZZZ99999", BUNDLE_ID).is_err());
    let ad_hoc = CODESIGN_OUTPUT.replace("TeamIdentifier=ABCDE12345", "TeamIdentifier=not set");
    assert!(check_signing_identity(&ad_hoc, TEAM_ID, BUNDLE_ID).is_err());
}

#[test]
fn refuses_an_app_with_another_bundle_id() {
    assert!(check_signing_identity(CODESIGN_OUTPUT, TEAM_ID, "com.evil.app").is_err());
}

#[test]
fn verifies_the_code_signature_against_a_requirement_on_the_pinned_team_id() {
    let args = codesign_verify_args("/tmp/x/NovaKey.app".as_ref(), "Y5K3N5Y6PY").unwrap();
    let expected: Vec<OsString> = [
        "--verify",
        "--deep",
        "--strict",
        "-R",
        r#"=anchor apple generic and certificate leaf[subject.OU] = "Y5K3N5Y6PY""#,
        "/tmp/x/NovaKey.app",
    ]
    .iter()
    .map(OsString::from)
    .collect();
    assert_eq!(args, expected);
}

#[test]
fn refuses_a_team_id_that_could_change_the_requirement() {
    for team_id in [r#"Y5K3N5Y6PY" or anchor apple"#, "Y5K3N5Y6P", "Y5K3N5Y6PYX", "y5k3n5y6py", "Y5K3N5 6PY", ""] {
        let result = codesign_verify_args("/tmp/x/NovaKey.app".as_ref(), team_id);
        assert!(result.is_err(), "{team_id:?}: {result:?}");
    }
}

#[test]
fn reads_the_mount_point_from_hdiutil_plist_output() {
    let plist = "<plist><dict><key>system-entities</key><array><dict><key>dev-entry</key><string>/dev/disk4</string></dict><dict><key>dev-entry</key><string>/dev/disk4s1</string><key>mount-point</key>\n\t<string>/private/tmp/x/dmg.Ab12</string></dict></array></dict></plist>";
    assert_eq!(parse_mount_point(plist), Some(PathBuf::from("/private/tmp/x/dmg.Ab12")));
    assert_eq!(parse_mount_point("<plist><dict></dict></plist>"), None);
}

// ---- Product table ----

#[test]
fn every_manifest_url_matches_the_novasuite_snapshot() {
    let snapshot = include_str!("../../../src/ui/catalog.data.js");
    assert!(!PRODUCTS.is_empty());
    for product in PRODUCTS {
        let urls = [product.windows.map(|w| w.manifest_url), product.mac.map(|m| m.manifest_url)];
        for manifest in urls.into_iter().flatten() {
            assert!(snapshot.contains(&format!("\"url\": \"{manifest}\"")), "{}: {manifest}", product.slug);
        }
    }
}

#[test]
fn a_product_without_its_publisher_or_team_id_fails_before_any_download() {
    for product in PRODUCTS {
        for os in [Os::Windows, Os::Mac] {
            let missing = match os {
                Os::Windows => product.windows.is_some_and(|w| w.publishers.is_none()),
                Os::Mac => product.mac.is_some_and(|m| m.team_id.is_none()),
            };
            if !missing {
                continue;
            }
            let fake = Fake::new(String::new());
            let (result, _) = install_on(&fake, *product, os, Arch::X64);
            assert!(matches!(result, Err(InstallError::MissingData(_))), "{} {os:?}: {result:?}", product.slug);
            assert!(fake.calls().is_empty(), "{} {os:?}: {:?}", product.slug, fake.calls());
        }
    }
}

/// A copy of a real `PRODUCTS` entry under a fresh slug, so the busy guard
/// cannot clash with the table loop above, which runs in parallel.
fn table_product(slug: &str) -> Product {
    let mut product = *PRODUCTS.iter().find(|product| product.slug == slug).unwrap();
    product.slug = unique_slug();
    product
}

/// Lumia's pinned publisher is the leaf certificate CN of the signed build
/// `lumia/release/Lumia Setup 1.1.4.exe` (NOV-076).
#[test]
fn installs_lumia_on_windows_checking_its_pinned_publisher() {
    let fake = Fake::new(windows_yml("Lumia-Setup-1.1.4.exe", &sha512_b64(PAYLOAD)));
    let (result, _) = install_on(&fake, table_product("lumia"), Os::Windows, Arch::X64);
    assert_eq!(result, Ok(()));
    assert_eq!(
        fake.calls(),
        vec![
            "fetch https://release.lumia.asia/latest.yml",
            "download https://release.lumia.asia/Lumia-Setup-1.1.4.exe",
            "authenticode Lumia-Setup-1.1.4.exe Creativeforce.io, Inc. | CreativeForce inc",
            "run",
        ]
    );
    assert!(fake.temp_is_empty());
}

/// NovaKey's pinned publisher is the leaf certificate CN of the signed
/// `novakey/build/NovaKey.exe`, the file its release workflow zips (NOV-076).
#[test]
fn installs_novakey_on_windows_checking_its_pinned_publisher() {
    let host = "https://pub-7caaa511a0944e589f8c9a3382975fbd.r2.dev";
    let mut fake = Fake::new(format!(
        r#"{{"version":"0.3.7","windows":{{"url":"{host}/v0.3.7/NovaKey-windows.zip","sha256":"{}"}}}}"#,
        sha256_hex(PAYLOAD)
    ));
    fake.zip_files = vec![("NovaKey.exe".into(), b"exe".to_vec())];
    let (result, _) = install_on(&fake, table_product("novakey"), Os::Windows, Arch::X64);
    assert_eq!(result, Ok(()));
    assert_eq!(fake.calls()[0], format!("fetch {host}/latest/latest.json"));
    assert!(fake.calls().contains(&"authenticode NovaKey.exe Creativeforce.io, Inc.".to_string()), "{:?}", fake.calls());
    assert_eq!(fs::read(fake.programs().join("NovaKey").join("NovaKey.exe")).unwrap(), b"exe");
    assert!(fake.temp_is_empty());
}

/// NovaPad's pinned publisher is the `publisherName` electron-builder wrote
/// from `AZURE_PUBLISHER_NAME` into
/// `notepadandmore/dist/win-unpacked/resources/app-update.yml:7-8` (NOV-079).
#[test]
fn installs_novapad_on_windows_checking_its_pinned_publisher() {
    let host = "https://pub-d2278ebfc6e74887b1c58c069c7119e7.r2.dev";
    let fake = Fake::new(windows_yml("NovaPad-Setup-1.6.18.exe", &sha512_b64(PAYLOAD)));
    let (result, _) = install_on(&fake, table_product("novapad"), Os::Windows, Arch::X64);
    assert_eq!(result, Ok(()));
    assert_eq!(
        fake.calls(),
        vec![
            format!("fetch {host}/latest.yml"),
            format!("download {host}/NovaPad-Setup-1.6.18.exe"),
            "authenticode NovaPad-Setup-1.6.18.exe Creativeforce.io, Inc. | CreativeForce inc".to_string(),
            "run".to_string(),
        ]
    );
    assert!(fake.temp_is_empty());
}

/// NovaProxy's `_x64-setup.exe` is Tauri's NSIS bundle
/// (`novaproxy/scripts/write-release-manifest.mjs:45`), so it runs with `/S`,
/// after the check against its pinned publisher.
#[test]
fn runs_the_novaproxy_exe_as_an_nsis_installer() {
    let fake = Fake::new(windows_yml("NovaProxy_0.1.0_x64-setup.exe", &sha512_b64(PAYLOAD)));
    let (result, _) = install_on(&fake, table_product("novaproxy"), Os::Windows, Arch::X64);
    assert_eq!(result, Ok(()));
    let signers = AZURE_SIGNERS.join(" | ");
    assert!(fake.calls().contains(&format!("authenticode NovaProxy_0.1.0_x64-setup.exe {signers}")), "{:?}", fake.calls());
    assert_eq!(fake.runs.borrow()[0].1, vec![OsString::from("/S")]);
    assert!(fake.temp_is_empty());
}

/// The common names the Azure Trusted Signing certificate has been seen
/// with, in the case the certificate itself has: `Creativeforce.io, Inc.`
/// on the Lumia v3.0.2 update (NOV-098) and `CreativeForce inc` on
/// `lumia/release/Lumia Setup 1.1.4.exe`. The CI secret
/// `AZURE_PUBLISHER_NAME` holds the name as a subject, `CN=…`; the signature
/// check compares the simple display name, without `CN=` (NOV-082).
const AZURE_SIGNERS: [&str; 2] = ["Creativeforce.io, Inc.", "CreativeForce inc"];
/// Every Windows app signed through the Azure Trusted Signing account.
const AZURE_SIGNED: [&str; 6] = ["novapad", "lumia", "novagitx", "nmtr", "novaproxy", "novapdf"];
/// Signer names that differ from an accepted one only by case, by being a
/// part of it, by extra text or by the `CN=` prefix: each must be refused.
const NEAR_MISSES: [&str; 10] = [
    "CreativeForce Inc",
    "creativeforce inc",
    "CREATIVEFORCE INC",
    "CreativeForce",
    "Creativeforce.io",
    "Creativeforce.io, Inc",
    "CreativeForce.io, Inc.",
    "CN=CreativeForce inc",
    " CreativeForce inc",
    "Creativeforce.io, Inc. Evil",
];
/// The CI secret `APPLE_TEAM_ID` every macOS release workflow signs and
/// notarizes with (NOV-082).
const APPLE_TEAM: &str = "Y5K3N5Y6PY";

fn table_entry(slug: &str) -> &'static Product {
    PRODUCTS.iter().find(|product| product.slug == slug).unwrap_or_else(|| panic!("{slug} is not in PRODUCTS"))
}

/// nmtr and NovaGitX build with electron-builder's `azureSignOptions`, like
/// Lumia and NovaPad; NovaProxy and NovaQuire sign through the same Azure
/// Trusted Signing account and certificate profile secrets (NOV-082,
/// NOV-090).
#[test]
fn plans_a_windows_install_checking_the_azure_signer_for_nmtr_novaproxy_novaquire_and_novagitx() {
    let mut failures = Vec::new();
    for slug in ["nmtr", "novaproxy", "novapdf", "novagitx"] {
        let product = table_entry(slug);
        match plan(product, Os::Windows) {
            Ok((manifest_url, format, Target::Windows { publishers, .. })) => {
                if publishers != AZURE_SIGNERS {
                    failures.push(format!("{slug}: publishers {publishers:?}"));
                }
                if manifest_url != product.windows.unwrap().manifest_url || format != ManifestFormat::Yaml {
                    failures.push(format!("{slug}: manifest {manifest_url} {format:?}"));
                }
            }
            Ok(_) => failures.push(format!("{slug}: planned a macOS install")),
            Err(error) => failures.push(format!("{slug}: {error}")),
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

/// The signer names `plan` takes from the real table for a Windows install.
fn planned_signers(slug: &str) -> &'static [&'static str] {
    match plan(table_entry(slug), Os::Windows) {
        Ok((_, _, Target::Windows { publishers, .. })) => publishers,
        Ok(_) => panic!("{slug}: planned a macOS install"),
        Err(error) => panic!("{slug}: {error}"),
    }
}

/// A real Lumia update was refused: 'signed by "Creativeforce.io, Inc.",
/// expected "CreativeForce inc"' (NOV-098). Every app signed through the
/// Azure account accepts both names the certificate has been seen with.
#[test]
fn accepts_either_creativeforce_signer_name_for_every_azure_signed_windows_app() {
    let mut failures = Vec::new();
    for slug in AZURE_SIGNED {
        let publishers = planned_signers(slug);
        for signer in AZURE_SIGNERS {
            if let Err(error) = check_signer(Some(signer), publishers) {
                failures.push(format!("{slug}: {error}"));
            }
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

/// NovaKey's own certificate is unchanged (NOV-076).
#[test]
fn keeps_novakey_pinned_to_its_own_signer_only() {
    let publishers = planned_signers("novakey");
    assert_eq!(publishers, ["Creativeforce.io, Inc."]);
    assert_eq!(check_signer(Some("Creativeforce.io, Inc."), publishers), Ok(()));
}

#[test]
fn refuses_a_near_miss_signer_for_every_windows_app_in_the_table() {
    let mut accepted = Vec::new();
    for product in PRODUCTS.iter().filter(|product| product.windows.is_some()) {
        let publishers = planned_signers(product.slug);
        for signer in NEAR_MISSES {
            if check_signer(Some(signer), publishers).is_ok() {
                accepted.push(format!("{}: {signer:?}", product.slug));
            }
        }
    }
    assert!(accepted.is_empty(), "{accepted:#?}");
}

#[test]
fn names_the_signer_and_every_accepted_name_when_refusing() {
    assert_eq!(
        check_signer(Some("CreativeForce Inc"), &AZURE_SIGNERS),
        Err(r#"signed by "CreativeForce Inc", expected "Creativeforce.io, Inc." or "CreativeForce inc""#.into())
    );
}

#[test]
fn refuses_a_signer_that_could_not_be_read() {
    assert_eq!(check_signer(None, &AZURE_SIGNERS), Err("could not read the signer".into()));
}

/// The Lumia update that failed, run again through the real table entry and
/// the real signer check.
#[test]
fn installs_a_lumia_update_signed_as_creativeforce_io_inc() {
    let mut fake = Fake::new(windows_yml("Lumia-Setup-3.0.2.exe", &sha512_b64(PAYLOAD)));
    fake.signer = Some("Creativeforce.io, Inc.");
    let (result, events) = install_on(&fake, table_product("lumia"), Os::Windows, Arch::X64);
    assert_eq!(result, Ok(()));
    assert!(fake.called("run"), "{:?}", fake.calls());
    assert_eq!(events.last(), Some(&Progress::Done));
    assert!(fake.temp_is_empty());
}

#[test]
fn aborts_a_lumia_update_signed_by_a_near_miss_name_and_deletes_the_download() {
    let mut fake = Fake::new(windows_yml("Lumia-Setup-3.0.2.exe", &sha512_b64(PAYLOAD)));
    fake.signer = Some("CreativeForce Inc");
    let (result, _) = install_on(&fake, table_product("lumia"), Os::Windows, Arch::X64);
    assert!(
        matches!(result, Err(InstallError::Signature(ref error)) if error.starts_with(r#"signed by "CreativeForce Inc""#)),
        "{result:?}"
    );
    assert!(!fake.called("run"), "{:?}", fake.calls());
    assert!(fake.temp_is_empty());
}

#[test]
fn plans_a_macos_install_checking_the_team_id_for_each_app_signed_with_it() {
    let mut failures = Vec::new();
    for slug in ["novapad", "lumia", "novafinder", "novagitx", "nmtr", "novaproxy", "novapdf"] {
        let product = table_entry(slug);
        let release = product.mac.unwrap();
        match plan(product, Os::Mac) {
            Ok((manifest_url, format, Target::Mac { team_id, bundle_id, .. })) => {
                if team_id != APPLE_TEAM || bundle_id != release.bundle_id {
                    failures.push(format!("{slug}: team {team_id:?}, bundle {bundle_id}"));
                }
                if manifest_url != release.manifest_url || format != ManifestFormat::Yaml {
                    failures.push(format!("{slug}: manifest {manifest_url} {format:?}"));
                }
            }
            Ok(_) => failures.push(format!("{slug}: planned a Windows install")),
            Err(error) => failures.push(format!("{slug}: {error}")),
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

/// `SUPublicEDKey` in novakey `Resources/Info.plist:28-29` and NovaClipboard
/// `NovaClipboard/Resources/Info.plist:34-35` (NOV-183, NOV-187).
const SHARED_SPARKLE_KEY: &str = "GvwA2ib22SwaKO/Eghp7J0EBf9qLNF1Zh6gZyksxUqo=";

#[test]
fn plans_appcast_installs_of_novakey_and_novaclipboard_with_the_team_id_and_sparkle_key() {
    let mut failures = Vec::new();
    for (slug, bundle) in [("novaclipboard", "io.haunc.NovaClipboard"), ("novakey", "com.novakey.inputmethod")] {
        let product = table_entry(slug);
        let release = product.mac.unwrap();
        match plan(product, Os::Mac) {
            Ok((manifest_url, format, Target::Mac { team_id, bundle_id, sparkle_key })) => {
                if team_id != APPLE_TEAM || bundle_id != bundle || sparkle_key != Some(SHARED_SPARKLE_KEY) {
                    failures.push(format!("{slug}: team {team_id:?}, bundle {bundle_id}, key {sparkle_key:?}"));
                }
                if manifest_url != release.manifest_url || format != ManifestFormat::Appcast {
                    failures.push(format!("{slug}: manifest {manifest_url} {format:?}"));
                }
            }
            Ok(_) => failures.push(format!("{slug}: planned a Windows install")),
            Err(error) => failures.push(format!("{slug}: {error}")),
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

#[test]
fn reads_an_appcast_with_the_pinned_shared_sparkle_key() {
    let text = novakey_appcast("0.6.0", PAYLOAD);
    let asset = parse_appcast(&text, &url(APPCAST_MANIFEST), SHARED_SPARKLE_KEY).unwrap();
    assert!(matches!(asset.hash, Hash::Ed25519 { .. }), "{:?}", asset.hash);
}

#[test]
fn refuses_an_appcast_product_without_a_sparkle_key_before_any_download() {
    let fake = appcast_fake("0.6.0");
    let (result, _) = install_on(&fake, appcast_product(None), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::MissingData(ref what)) if what.contains("Sparkle")), "{result:?}");
    assert!(fake.calls().is_empty(), "{:?}", fake.calls());
}

// ---- Run guard and lookup ----

#[test]
fn refuses_a_second_install_of_the_same_product_while_one_runs() {
    let first = begin("guard-test").unwrap();
    assert!(matches!(begin("guard-test"), Err(InstallError::Busy(_))));
    assert!(begin("guard-test-other").is_ok());
    drop(first);
    assert!(begin("guard-test").is_ok());
}

/// The refused call only rejects: an error event would land in the event
/// stream of the install that is still running for the same product.
#[test]
fn refuses_a_second_install_without_touching_the_running_ones_events() {
    let fake = nsis_fake();
    let mut product = nsis_product();
    product.slug = "guard-run-test";
    let _running = begin("guard-run-test").unwrap();
    let (result, events) = install_on(&fake, product, Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::Busy(_))), "{result:?}");
    assert!(events.is_empty(), "{events:?}");
    assert!(fake.calls().is_empty());
}

#[test]
fn refuses_an_unknown_or_unsafe_product_id() {
    let fake = nsis_fake();
    for id in ["nope", "../novapad", "NovaPad", ""] {
        let mut events = Vec::new();
        let result = run_install(&[nsis_product()], id, Os::Windows, Arch::X64, &fake, &mut |p| events.push(p));
        assert!(matches!(result, Err(InstallError::UnknownProduct(_))), "{id:?}: {result:?}");
        assert!(matches!(events.as_slice(), [Progress::Error(_)]), "{events:?}");
    }
    assert!(fake.calls().is_empty());
}

#[test]
fn refuses_a_product_without_a_release_for_this_os() {
    let fake = nsis_fake();
    let (result, _) = install_on(&fake, nsis_product(), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::NoRelease(_))), "{result:?}");
    assert!(fake.calls().is_empty());
}

// ---- Windows installs ----

#[test]
fn installs_an_nsis_exe_silently_after_the_hash_and_signature_checks() {
    let fake = nsis_fake();
    let (result, _) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
    assert_eq!(result, Ok(()));
    assert_eq!(
        fake.calls(),
        vec![
            format!("fetch {WIN_MANIFEST}"),
            "download https://r2.test/NovaPad-Setup-1.6.18.exe".to_string(),
            format!("authenticode NovaPad-Setup-1.6.18.exe {PUBLISHER}"),
            "run".to_string(),
        ]
    );
    let runs = fake.runs.borrow();
    assert_eq!(runs[0].0.file_name().unwrap(), "NovaPad-Setup-1.6.18.exe");
    assert_eq!(runs[0].1, vec![OsString::from("/S")]);
    assert!(runs[0].0.starts_with(fake.temp_root()));
    assert!(fake.temp_is_empty());
}

#[test]
fn reports_download_percent_then_verifying_installing_and_done() {
    let mut fake = nsis_fake();
    fake.chunks = vec![(0, Some(4)), (1, Some(4)), (2, Some(4)), (2, Some(4)), (4, Some(4))];
    let (_, events) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
    assert_eq!(
        events,
        vec![
            downloading(Some(0), 0, Some(4), None),
            downloading(Some(25), 1, Some(4), None),
            downloading(Some(50), 2, Some(4), None),
            downloading(Some(100), 4, Some(4), None),
            Progress::Verifying,
            Progress::Installing,
            Progress::Done,
        ]
    );
}

#[test]
fn reports_downloading_without_percent_when_the_size_is_unknown() {
    let mut fake = nsis_fake();
    fake.chunks = vec![(0, None), (3, None), (15, None)];
    let (_, events) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
    assert_eq!(events[0], downloading(None, 0, None, None));
    assert_eq!(events[1], Progress::Verifying);
}

/// The speed is measured over at least a second, so it is unknown before
/// that and stays until the next full second has been measured.
#[test]
fn reports_bytes_per_second_once_a_second_of_download_has_passed() {
    let mut fake = nsis_fake();
    fake.chunks = vec![(0, Some(3000)), (1000, Some(3000)), (2000, Some(3000)), (3000, Some(3000))];
    fake.chunk_times = vec![0, 500, 1000, 1500];
    let (_, events) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
    assert_eq!(
        events[..4],
        [
            downloading(Some(0), 0, Some(3000), None),
            downloading(Some(33), 1000, Some(3000), None),
            downloading(Some(66), 2000, Some(3000), Some(2000)),
            downloading(Some(100), 3000, Some(3000), Some(2000)),
        ]
    );
}

/// Without a size the percent never changes, so the bytes and speed still
/// reach the UI every half second.
#[test]
fn reports_bytes_every_half_second_when_the_percent_does_not_change() {
    let mut fake = nsis_fake();
    fake.chunks = vec![(0, None), (10, None), (20, None), (30, None), (40, None)];
    fake.chunk_times = vec![0, 200, 600, 900, 1100];
    let (_, events) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
    assert_eq!(
        events[..4],
        [
            downloading(None, 0, None, None),
            downloading(None, 20, None, None),
            downloading(None, 40, None, Some(36)),
            Progress::Verifying,
        ]
    );
}

// ---- Pause and cancel ----

#[test]
fn cancels_a_running_download_and_deletes_it() {
    let mut fake = nsis_fake();
    fake.chunks = vec![(0, Some(4)), (1, Some(4)), (2, Some(4)), (4, Some(4))];
    let product = nsis_product();
    let slug = product.slug;
    let mut events = Vec::new();
    let result = run_install(&[product], slug, Os::Windows, Arch::X64, &fake, &mut |progress| {
        if events.is_empty() {
            assert_eq!(cancel(slug), Ok(()));
        }
        events.push(progress);
    });
    assert_eq!(result, Err(InstallError::Cancelled));
    assert_eq!(events, vec![downloading(Some(0), 0, Some(4), None), Progress::Cancelled]);
    assert!(!fake.called("authenticode") && !fake.called("run"), "{:?}", fake.calls());
    assert!(fake.temp_is_empty());
}

#[test]
fn cancels_after_the_checks_without_running_the_installer() {
    let fake = nsis_fake();
    let product = nsis_product();
    let slug = product.slug;
    let mut events = Vec::new();
    let result = run_install(&[product], slug, Os::Windows, Arch::X64, &fake, &mut |progress| {
        if progress == Progress::Verifying {
            assert_eq!(cancel(slug), Ok(()));
        }
        events.push(progress);
    });
    assert_eq!(result, Err(InstallError::Cancelled));
    assert_eq!(events, vec![Progress::Verifying, Progress::Cancelled]);
    assert!(fake.called("authenticode"), "the checks still run: {:?}", fake.calls());
    assert!(!fake.called("run"));
    assert!(fake.temp_is_empty());
}

#[test]
fn cancels_a_portable_zip_before_it_is_copied_into_programs() {
    let mut fake = Fake::new(novakey_json(&sha256_hex(PAYLOAD)));
    fake.zip_files = vec![("NovaKey.exe".into(), b"exe".to_vec())];
    let product = portable_product();
    let slug = product.slug;
    let result = run_install(&[product], slug, Os::Windows, Arch::X64, &fake, &mut |progress| {
        if progress == Progress::Verifying {
            assert_eq!(cancel(slug), Ok(()));
        }
    });
    assert_eq!(result, Err(InstallError::Cancelled));
    assert!(!fake.programs().join("NovaKey").exists());
    assert!(fake.temp_is_empty());
}

#[test]
fn cancels_a_mac_install_before_the_app_is_copied_and_still_detaches() {
    let fake = mac_fake();
    let product = mac_product(Some(TEAM_ID));
    let slug = product.slug;
    let result = run_install(&[product], slug, Os::Mac, Arch::Arm64, &fake, &mut |progress| {
        if progress == Progress::Verifying {
            assert_eq!(cancel(slug), Ok(()));
        }
    });
    assert_eq!(result, Err(InstallError::Cancelled));
    assert!(!fake.called("copy_app"), "{:?}", fake.calls());
    assert!(fake.called("detach_dmg"));
    assert!(entries(&fake.app_dirs[0]).is_empty());
    assert!(fake.temp_is_empty());
}

/// A running installer cannot be stopped halfway without leaving a broken
/// app, so once it has started pause and cancel are refused.
#[test]
fn refuses_to_pause_or_cancel_once_the_installer_runs() {
    let fake = nsis_fake();
    let product = nsis_product();
    let slug = product.slug;
    let mut refused = Vec::new();
    let result = run_install(&[product], slug, Os::Windows, Arch::X64, &fake, &mut |progress| {
        if progress == Progress::Installing {
            refused.push(cancel(slug));
            refused.push(pause(slug));
        }
    });
    assert_eq!(result, Ok(()));
    assert_eq!(refused, vec![Err(InstallError::Installing(slug.into())), Err(InstallError::Installing(slug.into()))]);
}

#[test]
fn refuses_to_pause_resume_or_cancel_a_product_that_is_not_installing() {
    let slug = unique_slug();
    assert_eq!(cancel(slug), Err(InstallError::NotRunning(slug.into())));
    assert_eq!(pause(slug), Err(InstallError::NotRunning(slug.into())));
    assert_eq!(resume(slug), Err(InstallError::NotRunning(slug.into())));
    let long = "x".repeat(100);
    assert_eq!(cancel(&long), Err(InstallError::NotRunning("x".repeat(40))));
}

#[test]
fn pauses_the_download_until_resumed_then_carries_on() {
    let mut fake = nsis_fake();
    fake.chunks = vec![(0, Some(4)), (2, Some(4)), (2, Some(4)), (4, Some(4))];
    let product = nsis_product();
    let slug = product.slug;
    let resumed = Arc::new(AtomicBool::new(false));
    let mut seen = Vec::new();
    let result = run_install(&[product], slug, Os::Windows, Arch::X64, &fake, &mut |progress| {
        if seen.is_empty() {
            assert_eq!(pause(slug), Ok(()));
            let resumed = Arc::clone(&resumed);
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(100));
                resumed.store(true, Ordering::SeqCst);
                resume(slug).unwrap();
            });
        }
        seen.push((progress, resumed.load(Ordering::SeqCst)));
    });
    assert_eq!(result, Ok(()));
    assert_eq!(
        seen,
        vec![
            (downloading(Some(0), 0, Some(4), None), false),
            (Progress::Paused, false),
            (downloading(Some(50), 2, Some(4), None), true),
            (downloading(Some(100), 4, Some(4), None), true),
            (Progress::Verifying, true),
            (Progress::Installing, true),
            (Progress::Done, true),
        ]
    );
}

/// The time spent paused is not counted as download time.
#[test]
fn measures_the_speed_again_after_a_pause() {
    let mut fake = nsis_fake();
    fake.chunks = vec![(0, Some(4000)), (1000, Some(4000)), (2000, Some(4000)), (3000, Some(4000))];
    fake.chunk_times = vec![0, 1000, 3000, 4000];
    let product = nsis_product();
    let slug = product.slug;
    let mut events = Vec::new();
    run_install(&[product], slug, Os::Windows, Arch::X64, &fake, &mut |progress| {
        if events.len() == 1 {
            pause(slug).unwrap();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(50));
                resume(slug).unwrap();
            });
        }
        events.push(progress);
    })
    .unwrap();
    assert_eq!(
        events[..5],
        [
            downloading(Some(0), 0, Some(4000), None),
            downloading(Some(25), 1000, Some(4000), Some(1000)),
            Progress::Paused,
            downloading(Some(50), 2000, Some(4000), None),
            downloading(Some(75), 3000, Some(4000), Some(1000)),
        ]
    );
}

#[test]
fn cancels_a_paused_download() {
    let mut fake = nsis_fake();
    fake.chunks = vec![(0, Some(4)), (2, Some(4)), (4, Some(4))];
    let product = nsis_product();
    let slug = product.slug;
    let mut events = Vec::new();
    let result = run_install(&[product], slug, Os::Windows, Arch::X64, &fake, &mut |progress| {
        if events.is_empty() {
            pause(slug).unwrap();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(50));
                cancel(slug).unwrap();
            });
        }
        events.push(progress);
    });
    assert_eq!(result, Err(InstallError::Cancelled));
    assert_eq!(events, vec![downloading(Some(0), 0, Some(4), None), Progress::Paused, Progress::Cancelled]);
    assert!(!fake.called("authenticode"));
    assert!(fake.temp_is_empty());
}

// ---- Release notes ----

#[test]
fn reads_release_notes_and_version_from_latest_yml() {
    let text = "version: 1.9.0\nfiles:\n  - url: NovaGitX-Setup-1.9.0.exe\n    sha512: abc\nreleaseNotes: Adds the rebase timeline.\nreleaseDate: '2026-11-26T10:00:00.000Z'\n";
    assert_eq!(
        parse_release_notes(text, ManifestFormat::Yaml),
        Ok(ReleaseNotes { version: Some("1.9.0".into()), notes: Some("Adds the rebase timeline.".into()) })
    );
}

/// electron-builder writes notes of several lines as a YAML block.
#[test]
fn reads_release_notes_written_as_a_yaml_block() {
    let text = "version: 1.9.0\nreleaseNotes: |-\n  - Interactive rebase timeline.\n\n  - Fixed SSH # forwarding.\nreleaseDate: '2026-11-26'\n";
    assert_eq!(
        parse_release_notes(text, ManifestFormat::Yaml).unwrap().notes.as_deref(),
        Some("- Interactive rebase timeline.\n\n- Fixed SSH # forwarding.")
    );
}

/// NovaProxy and NovaQuire write `notes:` as a quoted string, escaping `"` and `\`.
#[test]
fn reads_quoted_notes_from_a_platforms_yml() {
    let text = "version: \"2.4.1\"\ntag: \"v2.4.1\"\nnotes: \"Fix \\\"#12\\\" and C:\\\\path\"\nplatforms:\n  windows-x86_64:\n    notes: \"not this\"\n";
    assert_eq!(
        parse_release_notes(text, ManifestFormat::Yaml),
        Ok(ReleaseNotes { version: Some("2.4.1".into()), notes: Some("Fix \"#12\" and C:\\path".into()) })
    );
}

/// electron-builder's YAML writer quotes with `'`, doubling a `'` inside.
#[test]
fn reads_single_quoted_release_notes() {
    let text = "version: 1.9.0\nreleaseNotes: 'Fixes: the app''s #1 crash'\n";
    assert_eq!(
        parse_release_notes(text, ManifestFormat::Yaml).unwrap().notes.as_deref(),
        Some("Fixes: the app's #1 crash")
    );
}

#[test]
fn reads_notes_from_latest_json() {
    let text = r#"{"version":"0.3.7","notes":"Bug fixes","windows":{"url":"https://r2.test/a.zip"}}"#;
    assert_eq!(
        parse_release_notes(text, ManifestFormat::Json),
        Ok(ReleaseNotes { version: Some("0.3.7".into()), notes: Some("Bug fixes".into()) })
    );
}

#[test]
fn reports_no_notes_when_the_manifest_has_none() {
    assert_eq!(
        parse_release_notes(&windows_yml("a.exe", "abc"), ManifestFormat::Yaml),
        Ok(ReleaseNotes { version: Some("1.6.18".into()), notes: None })
    );
    assert_eq!(
        parse_release_notes(r#"{"version":"0.3.7"}"#, ManifestFormat::Json),
        Ok(ReleaseNotes { version: Some("0.3.7".into()), notes: None })
    );
}

#[test]
fn refuses_release_notes_from_invalid_json_or_an_appcast() {
    assert!(matches!(parse_release_notes("{", ManifestFormat::Json), Err(InstallError::Manifest(_))));
    assert!(matches!(parse_release_notes("[]", ManifestFormat::Json), Err(InstallError::Manifest(_))));
    assert!(matches!(parse_release_notes("<rss/>", ManifestFormat::Appcast), Err(InstallError::Unsupported(_))));
}

#[test]
fn release_notes_payload_has_version_and_notes() {
    let notes = ReleaseNotes { version: Some("1.9.0".into()), notes: None };
    assert_eq!(notes.payload(), serde_json::json!({"version": "1.9.0", "notes": null}));
}

#[test]
fn fetches_release_notes_from_the_products_manifest_for_this_os() {
    let fake = Fake::new("version: 1.6.18\nreleaseNotes: Faster search.\n".into());
    let product = nsis_product();
    assert_eq!(
        release_notes(&[product], product.slug, Os::Windows, &fake),
        Ok(ReleaseNotes { version: Some("1.6.18".into()), notes: Some("Faster search.".into()) })
    );
    assert_eq!(fake.calls(), vec![format!("fetch {WIN_MANIFEST}")]);
}

#[test]
fn refuses_release_notes_for_an_unknown_product_or_one_without_this_os() {
    let fake = nsis_fake();
    let product = nsis_product();
    assert!(matches!(
        release_notes(&[product], "../novapad", Os::Windows, &fake),
        Err(InstallError::UnknownProduct(_))
    ));
    assert!(matches!(release_notes(&[product], product.slug, Os::Mac, &fake), Err(InstallError::NoRelease(_))));
    assert!(fake.calls().is_empty());
}

#[test]
fn reports_release_notes_that_cannot_be_fetched() {
    let mut fake = nsis_fake();
    fake.manifest = Err("HTTP 404".into());
    let product = nsis_product();
    let result = release_notes(&[product], product.slug, Os::Windows, &fake);
    assert!(matches!(result, Err(InstallError::Download(ref message)) if message.contains("HTTP 404")), "{result:?}");
}

// ---- GitHub release changelog (NOV-109) ----

#[test]
fn looks_a_version_up_by_its_v_tag_first_then_the_bare_version() {
    assert_eq!(release_tags("0.3.0", None), vec!["v0.3.0", "0.3.0"]);
    assert_eq!(release_tags("0.3.0", Some("v0.3.0")), vec!["v0.3.0", "0.3.0"]);
}

/// A release link whose tag is the bare version says the repo tags that way.
#[test]
fn looks_a_version_up_by_its_bare_tag_first_when_the_release_link_uses_one() {
    assert_eq!(release_tags("0.3.0", Some("0.3.0")), vec!["0.3.0", "v0.3.0"]);
}

#[test]
fn looks_a_version_that_already_starts_with_v_up_by_that_tag_only() {
    assert_eq!(release_tags("v0.3.0", None), vec!["v0.3.0"]);
}

/// The tag goes into an API URL path: anything but a plain version is refused.
#[test]
fn derives_no_tag_from_an_empty_or_odd_version() {
    for version in ["", " ", "0.3.0/../x", "0.3.0?x", "0.3 .0", "%2e%2e"] {
        assert_eq!(release_tags(version, None), Vec::<String>::new(), "{version:?}");
    }
}

/// The `notes` NovaProxy and NovaQuire write: a link to their release page.
const RELEASE_LINK: &str = "https://github.com/novapizza/novapdf/releases/tag/v0.3.0";
const API_V_TAG: &str = "https://api.github.com/repos/novapizza/novapdf/releases/tags/v0.3.0";
const API_BARE_TAG: &str = "https://api.github.com/repos/novapizza/novapdf/releases/tags/0.3.0";

fn linked_notes(version: Option<&str>, notes: &str) -> ReleaseNotes {
    ReleaseNotes { version: version.map(str::to_owned), notes: Some(notes.to_owned()) }
}

fn github_fake(answers: Vec<(&str, Result<Option<String>, String>)>) -> Fake {
    let mut fake = Fake::new(String::new());
    fake.github = answers.into_iter().map(|(url, answer)| (url.to_owned(), answer)).collect();
    fake
}

fn release_json(body: &str) -> Result<Option<String>, String> {
    Ok(Some(serde_json::json!({ "tag_name": "v0.3.0", "body": body }).to_string()))
}

#[test]
fn reads_the_changelog_from_the_github_release_of_the_version_in_the_release_link_repo() {
    let fake = github_fake(vec![(API_V_TAG, release_json("## Fixes\n- Faster open."))]);
    assert_eq!(
        github_changelog(&linked_notes(Some("0.3.0"), RELEASE_LINK), &fake).as_deref(),
        Some("## Fixes\n- Faster open.")
    );
    assert_eq!(fake.calls(), vec![format!("github {API_V_TAG}")]);
}

#[test]
fn tries_the_bare_version_tag_when_the_v_tag_is_not_found() {
    let fake = github_fake(vec![(API_V_TAG, Ok(None)), (API_BARE_TAG, release_json("Bare tag notes."))]);
    assert_eq!(
        github_changelog(&linked_notes(Some("0.3.0"), RELEASE_LINK), &fake).as_deref(),
        Some("Bare tag notes.")
    );
    assert_eq!(fake.calls(), vec![format!("github {API_V_TAG}"), format!("github {API_BARE_TAG}")]);
}

/// A private repo or a missing release answers 404: the UI keeps the link.
#[test]
fn has_no_changelog_when_no_tag_of_the_version_is_found() {
    let fake = github_fake(vec![]);
    assert_eq!(github_changelog(&linked_notes(Some("0.3.0"), RELEASE_LINK), &fake), None);
    assert_eq!(fake.calls().len(), 2);
}

/// A rate limit (403/429), a timeout or a network error ends the lookup at
/// once: a second request would fail the same way and only delay the link.
#[test]
fn has_no_changelog_and_stops_looking_when_github_cannot_be_read() {
    for error in [
        "HTTP status client error (403 Forbidden) for url (https://api.github.com/...)",
        "HTTP status client error (429 Too Many Requests)",
        "error sending request: operation timed out",
    ] {
        let fake = github_fake(vec![(API_V_TAG, Err(error.into())), (API_BARE_TAG, release_json("never read"))]);
        assert_eq!(github_changelog(&linked_notes(Some("0.3.0"), RELEASE_LINK), &fake), None, "{error}");
        assert_eq!(fake.calls(), vec![format!("github {API_V_TAG}")], "{error}");
    }
}

/// The repo comes only from a release link the manifest gives; anything else
/// asks GitHub nothing.
#[test]
fn asks_github_nothing_when_the_notes_are_not_a_github_release_link() {
    for notes in [
        "Faster search.",
        "javascript:alert(1)",
        "http://github.com/novapizza/novapdf/releases/tag/v0.3.0",
        "https://github.com.evil.test/novapizza/novapdf/releases/tag/v0.3.0",
        "https://evil.test/novapizza/novapdf/releases/tag/v0.3.0",
        "https://github.com:8443/novapizza/novapdf/releases/tag/v0.3.0",
        "https://user:pw@github.com/novapizza/novapdf/releases/tag/v0.3.0",
        "https://github.com/novapizza/novapdf/releases/download/v0.3.0",
        "https://github.com/novapizza/novapdf/releases/tag/v0.3.0/extra",
        "https://github.com/novapizza/nova%20pdf/releases/tag/v0.3.0",
        "https://github.com/novapizza/../releases/tag/v0.3.0",
    ] {
        let fake = github_fake(vec![]);
        assert_eq!(github_changelog(&linked_notes(Some("0.3.0"), notes), &fake), None, "{notes}");
        assert!(fake.calls().is_empty(), "{notes}: {:?}", fake.calls());
    }
}

#[test]
fn has_no_changelog_when_the_release_has_no_body_or_is_not_json() {
    for answer in [
        release_json(""),
        release_json("  \n "),
        Ok(Some(r#"{"tag_name":"v0.3.0","body":null}"#.into())),
        Ok(Some(r#"{"tag_name":"v0.3.0"}"#.into())),
        Ok(Some("<html>".into())),
    ] {
        let fake = github_fake(vec![(API_V_TAG, answer.clone())]);
        assert_eq!(github_changelog(&linked_notes(Some("0.3.0"), RELEASE_LINK), &fake), None, "{answer:?}");
    }
}

#[test]
fn release_notes_payload_adds_the_github_changelog_or_null() {
    let notes = linked_notes(Some("0.3.0"), RELEASE_LINK);
    let found = github_fake(vec![(API_V_TAG, release_json("- Faster open."))]);
    assert_eq!(
        release_notes_payload(&notes, &found),
        serde_json::json!({"version": "0.3.0", "notes": RELEASE_LINK, "changelog": "- Faster open."})
    );
    let rate_limited = github_fake(vec![(API_V_TAG, Err("HTTP status client error (403 Forbidden)".into()))]);
    assert_eq!(
        release_notes_payload(&notes, &rate_limited),
        serde_json::json!({"version": "0.3.0", "notes": RELEASE_LINK, "changelog": null})
    );
}

#[test]
fn asks_github_nothing_without_a_version_or_notes() {
    let fake = github_fake(vec![]);
    assert_eq!(github_changelog(&linked_notes(None, RELEASE_LINK), &fake), None);
    assert_eq!(github_changelog(&ReleaseNotes { version: Some("0.3.0".into()), notes: None }, &fake), None);
    assert!(fake.calls().is_empty());
}

// The News & Changelog page (NOV-116): the releases of a novapizza repo.

const API_RELEASES: &str = "https://api.github.com/repos/novapizza/novapdf/releases?per_page=10";

#[test]
fn reads_the_releases_of_a_novapizza_repo_in_the_order_github_lists_them() {
    let list = serde_json::json!([
        { "tag_name": "v0.3.0", "published_at": "2026-11-29T12:00:00Z", "body": "- Faster open.", "html_url": "https://github.com/novapizza/novapdf/releases/tag/v0.3.0" },
        { "tag_name": "v0.2.2", "published_at": "2026-11-01T08:00:00Z", "body": "Renamed to NovaQuire." },
    ]);
    let fake = github_fake(vec![(API_RELEASES, Ok(Some(list.to_string())))]);
    assert_eq!(
        repo_releases("novapdf", &fake),
        Ok(serde_json::json!([
            { "tag": "v0.3.0", "publishedAt": "2026-11-29T12:00:00Z", "body": "- Faster open." },
            { "tag": "v0.2.2", "publishedAt": "2026-11-01T08:00:00Z", "body": "Renamed to NovaQuire." },
        ]))
    );
    assert_eq!(fake.calls(), vec![format!("github {API_RELEASES}")]);
}

/// The repo name comes from the webview and becomes part of an API URL path.
#[test]
fn asks_github_nothing_for_a_repo_name_that_is_not_a_plain_github_name() {
    for repo in ["", ".", "..", ".hidden", "nova pdf", "novapdf/../x", "novapdf?x=1", "nova%2fpdf", "novapdf#x", &"x".repeat(101)] {
        let fake = github_fake(vec![]);
        assert!(repo_releases(repo, &fake).is_err(), "{repo:?}");
        assert!(fake.calls().is_empty(), "{repo:?}: {:?}", fake.calls());
    }
}

/// A missing or private repo answers 404: the page shows the release link.
#[test]
fn says_which_repo_github_does_not_have_when_it_answers_not_found() {
    let fake = github_fake(vec![]);
    assert_eq!(repo_releases("novapdf", &fake), Err("GitHub has no public repository novapizza/novapdf".to_string()));
}

#[test]
fn passes_on_why_github_could_not_be_read() {
    let error = "HTTP status client error (403 Forbidden) for url (https://api.github.com/...)";
    let fake = github_fake(vec![(API_RELEASES, Err(error.into()))]);
    assert_eq!(repo_releases("novapdf", &fake), Err(error.to_string()));
}

#[test]
fn refuses_an_answer_that_is_not_a_list_of_releases() {
    for answer in ["<html>", r#"{"message":"Moved"}"#, "null"] {
        let fake = github_fake(vec![(API_RELEASES, Ok(Some(answer.into())))]);
        assert_eq!(repo_releases("novapdf", &fake), Err("GitHub's answer is not a list of releases".to_string()), "{answer}");
    }
}

/// Fields GitHub leaves out or sends in another type are null; a release
/// without a tag cannot be named, so it is left out.
#[test]
fn keeps_only_releases_with_a_tag_and_nulls_missing_fields() {
    let list = serde_json::json!([
        { "tag_name": "v0.3.0", "published_at": null, "body": null },
        { "tag_name": 3, "body": "no tag" },
        { "body": "no tag either" },
        "not a release",
        { "tag_name": "v0.1.0", "published_at": 17, "body": ["x"] },
    ]);
    let fake = github_fake(vec![(API_RELEASES, Ok(Some(list.to_string())))]);
    assert_eq!(
        repo_releases("novapdf", &fake),
        Ok(serde_json::json!([
            { "tag": "v0.3.0", "publishedAt": null, "body": null },
            { "tag": "v0.1.0", "publishedAt": null, "body": null },
        ]))
    );
}

#[test]
fn aborts_and_removes_the_download_when_the_hash_does_not_match() {
    let fake = Fake::new(windows_yml("NovaPad-Setup-1.6.18.exe", &sha512_b64(b"other bytes")));
    let (result, events) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
    assert_eq!(result, Err(InstallError::HashMismatch));
    assert!(!fake.called("authenticode") && !fake.called("run"), "{:?}", fake.calls());
    assert!(fake.temp_is_empty());
    assert_eq!(events.last(), Some(&Progress::Error(InstallError::HashMismatch.to_string())));
}

#[test]
fn aborts_and_removes_the_download_when_the_signature_is_not_the_publishers() {
    let mut fake = nsis_fake();
    fake.authenticode = Err("signed by \"Someone Else\"".into());
    let (result, _) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::Signature(_))), "{result:?}");
    assert!(!fake.called("run"));
    assert!(fake.temp_is_empty());
}

#[test]
fn removes_a_partial_download_when_the_download_fails() {
    let mut fake = nsis_fake();
    fake.download_error = Some("connection reset".into());
    let (result, events) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::Download(_))), "{result:?}");
    assert!(fake.temp_is_empty());
    assert!(matches!(events.last(), Some(Progress::Error(message)) if message.contains("connection reset")));
}

#[test]
fn reports_a_manifest_that_cannot_be_fetched() {
    let mut fake = nsis_fake();
    fake.manifest = Err("HTTP 404".into());
    let (result, _) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::Download(_))), "{result:?}");
    assert!(!fake.called("download"));
}

#[test]
fn reports_an_installer_that_fails_and_still_cleans_up() {
    let mut fake = nsis_fake();
    fake.run_result = Err(exit_error(Some(2)));
    let (result, _) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::Install(_))), "{result:?}");
    assert!(fake.temp_is_empty());
}

/// A `run` failure as `RealSystem` words it; `None` is a program that could
/// not be started.
fn exit_error(exit_code: Option<i64>) -> RunError {
    let detail = match exit_code {
        Some(code) => format!("the installer ended with exit code: {code}"),
        None => "could not start NovaPad-Setup-1.6.18.exe: access is denied".into(),
    };
    RunError { exit_code, detail }
}

// NOV-205: 0xC0000005 (STATUS_ACCESS_VIOLATION), seen when Windows security
// software (SmartScreen, Defender file reputation) stops a silent installer.
#[test]
fn reports_an_installer_ended_with_0xc0000005_as_blocked_by_security_software() {
    for code in [-1_073_741_819_i64, 3_221_225_477_i64] {
        let mut fake = nsis_fake();
        fake.run_result = Err(exit_error(Some(code)));
        let (result, events) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
        assert_eq!(result, Err(InstallError::SecurityBlocked("NovaPad-Setup-1.6.18.exe".into())), "code {code}");
        let calls = fake.calls();
        let authenticode = calls.iter().position(|call| call.starts_with("authenticode")).unwrap();
        let run = calls.iter().position(|call| call == "run").unwrap();
        assert!(authenticode < run, "{calls:?}");
        assert!(fake.temp_is_empty());
        assert!(matches!(events.last(), Some(Progress::Error(message)) if message.contains("0xC0000005")), "{events:?}");
    }
}

#[test]
fn keeps_the_installer_failed_message_for_every_other_exit_code() {
    for code in [Some(0), Some(1), Some(2), Some(-1), Some(5), Some(0xC000_0006), Some(-1_073_741_818), None] {
        let mut fake = nsis_fake();
        fake.run_result = Err(exit_error(code));
        let (result, _) = install_on(&fake, nsis_product(), Os::Windows, Arch::X64);
        let expected = format!("NovaPad-Setup-1.6.18.exe: {}", exit_error(code).detail);
        assert_eq!(result, Err(InstallError::Install(expected)), "code {code:?}");
    }
}

#[test]
fn security_blocked_message_names_the_file_and_exit_code_and_claims_no_certainty() {
    let message = InstallError::SecurityBlocked("NovaPad-Setup-1.7.0.exe".into()).to_string();
    assert_eq!(
        message,
        "NovaPad-Setup-1.7.0.exe: the installer was stopped with exit code 0xC0000005; \
         Windows security software (SmartScreen or Defender) probably blocked it"
    );
}

#[test]
fn rejection_gives_the_ui_the_blocked_kind_and_exit_code() {
    let error = InstallError::SecurityBlocked("NovaPad-Setup-1.7.0.exe".into());
    assert_eq!(
        rejection(&error),
        serde_json::json!({ "kind": "blocked-by-security", "exitCode": "0xC0000005", "message": error.to_string() })
    );
}

#[test]
fn rejection_of_every_other_error_is_its_message() {
    for error in [InstallError::Install("NovaPad-Setup-1.7.0.exe: the installer ended with exit code: 2".into()), InstallError::HashMismatch] {
        assert_eq!(rejection(&error), serde_json::json!(error.to_string()));
    }
}

#[cfg(windows)]
#[test]
fn a_real_exit_status_keeps_its_code_and_the_current_message() {
    use std::os::windows::process::ExitStatusExt as _;
    use std::process::ExitStatus;
    assert_eq!(exit_result(ExitStatus::from_raw(0)), Ok(()));
    assert_eq!(
        exit_result(ExitStatus::from_raw(2)),
        Err(RunError { exit_code: Some(2), detail: "the installer ended with exit code: 2".into() })
    );
    assert_eq!(
        exit_result(ExitStatus::from_raw(0xC000_0005)),
        Err(RunError { exit_code: Some(-1_073_741_819), detail: "the installer ended with exit code: 0xc0000005".into() })
    );
}

#[test]
fn refuses_an_exe_with_unknown_installer_type_before_downloading() {
    let fake = nsis_fake();
    let product = windows_product(ManifestFormat::Yaml, None, Some(&[PUBLISHER]), None);
    let (result, _) = install_on(&fake, product, Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::MissingData(_))), "{result:?}");
    assert!(!fake.called("download"));
}

#[test]
fn installs_a_portable_zip_into_the_programs_folder_after_checking_its_exe() {
    let mut fake = Fake::new(novakey_json(&sha256_hex(PAYLOAD)));
    fake.zip_files = vec![("NovaKey.exe".into(), b"exe".to_vec()), ("res/a.dat".into(), b"data".to_vec())];
    let (result, _) = install_on(&fake, portable_product(), Os::Windows, Arch::X64);
    assert_eq!(result, Ok(()));
    assert!(fake.called("list_zip") && fake.called("extract_zip"));
    assert!(fake.calls().contains(&format!("authenticode NovaKey.exe {PUBLISHER}")));
    assert!(!fake.called("run"));
    assert_eq!(fs::read(fake.programs().join("NovaKey").join("NovaKey.exe")).unwrap(), b"exe");
    assert_eq!(fs::read(fake.programs().join("NovaKey").join("res").join("a.dat")).unwrap(), b"data");
    assert!(fake.temp_is_empty());
}

#[test]
fn replaces_a_portable_install_whole_and_leaves_no_staging_folders() {
    let mut fake = Fake::new(novakey_json(&sha256_hex(PAYLOAD)));
    fake.zip_files = vec![("NovaKey.exe".into(), b"new".to_vec())];
    write_file(&fake.programs().join("NovaKey").join("NovaKey.exe"), b"old");
    write_file(&fake.programs().join("NovaKey").join("stale.dll"), b"old");
    let (result, _) = install_on(&fake, portable_product(), Os::Windows, Arch::X64);
    assert_eq!(result, Ok(()));
    assert_eq!(entries(&fake.programs()), vec!["NovaKey"]);
    assert_eq!(entries(&fake.programs().join("NovaKey")), vec!["NovaKey.exe"]);
    assert_eq!(fs::read(fake.programs().join("NovaKey").join("NovaKey.exe")).unwrap(), b"new");
}

/// A running NovaKey.exe keeps its folder from being moved. The install must
/// fail without touching the installed copy.
#[cfg(windows)]
#[test]
fn leaves_the_installed_portable_app_intact_when_it_cannot_be_replaced() {
    use std::os::windows::fs::OpenOptionsExt;
    let mut fake = Fake::new(novakey_json(&sha256_hex(PAYLOAD)));
    fake.zip_files = vec![("NovaKey.exe".into(), b"new".to_vec()), ("added.dll".into(), b"new".to_vec())];
    let installed = fake.programs().join("NovaKey");
    write_file(&installed.join("NovaKey.exe"), b"old");
    // Like a running program: others may read it, not write, delete or move it.
    let _running = fs::OpenOptions::new().read(true).share_mode(1).open(installed.join("NovaKey.exe")).unwrap();
    let (result, _) = install_on(&fake, portable_product(), Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::Install(_))), "{result:?}");
    assert_eq!(entries(&fake.programs()), vec!["NovaKey"]);
    assert_eq!(entries(&installed), vec!["NovaKey.exe"]);
    assert_eq!(fs::read(installed.join("NovaKey.exe")).unwrap(), b"old");
    assert!(fake.temp_is_empty());
}

#[test]
fn refuses_a_zip_with_an_entry_outside_its_folder_before_extracting() {
    let mut fake = Fake::new(novakey_json(&sha256_hex(PAYLOAD)));
    fake.zip_files = vec![("NovaKey.exe".into(), b"exe".to_vec()), ("../evil.exe".into(), b"x".to_vec())];
    let (result, _) = install_on(&fake, portable_product(), Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::Install(_))), "{result:?}");
    assert!(!fake.called("extract_zip"));
    assert!(fake.temp_is_empty());
}

#[test]
fn refuses_a_zip_without_the_expected_exe() {
    let mut fake = Fake::new(novakey_json(&sha256_hex(PAYLOAD)));
    fake.zip_files = vec![("Other.exe".into(), b"exe".to_vec())];
    let (result, _) = install_on(&fake, portable_product(), Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::Install(_))), "{result:?}");
    assert!(!fake.programs().join("NovaKey").exists());
    assert!(fake.temp_is_empty());
}

#[test]
fn does_not_install_a_zip_whose_exe_signature_fails() {
    let mut fake = Fake::new(novakey_json(&sha256_hex(PAYLOAD)));
    fake.zip_files = vec![("NovaKey.exe".into(), b"exe".to_vec())];
    fake.authenticode = Err("not signed".into());
    let (result, _) = install_on(&fake, portable_product(), Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::Signature(_))), "{result:?}");
    assert!(!fake.programs().join("NovaKey").exists());
    assert!(fake.temp_is_empty());
}

#[test]
fn refuses_a_zip_without_portable_install_data_before_downloading() {
    let fake = Fake::new(novakey_json(&sha256_hex(PAYLOAD)));
    let product = windows_product(ManifestFormat::Json, None, Some(&[PUBLISHER]), None);
    let (result, _) = install_on(&fake, product, Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::MissingData(_))), "{result:?}");
    assert!(!fake.called("download"));
}

// ---- macOS installs ----

fn mac_fake() -> Fake {
    Fake::new(mac_yml(&sha512_b64(PAYLOAD)))
}

fn entries(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> =
        fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    names
}

#[test]
fn installs_the_app_from_a_dmg_into_applications_and_detaches_it() {
    let fake = mac_fake();
    let (result, events) = install_on(&fake, mac_product(Some(TEAM_ID)), Os::Mac, Arch::Arm64);
    assert_eq!(result, Ok(()));
    assert!(fake.calls().contains(&"download https://r2.test/NovaPad-arm64.dmg".to_string()));
    assert!(fake.calls().contains(&format!("verify_app {TEAM_ID} {BUNDLE_ID}")));
    assert!(fake.called("detach_dmg"));
    assert_eq!(entries(&fake.app_dirs[0]), vec!["NovaPad.app"]);
    assert!(fake.app_dirs[0].join("NovaPad.app/Contents/Info.plist").is_file());
    assert!(fake.temp_is_empty());
    assert_eq!(events.last(), Some(&Progress::Done));
}

#[test]
fn installs_the_app_from_a_zip_after_checking_its_entries() {
    let mut fake = Fake::new(mac_zip_yml(&sha512_b64(PAYLOAD)));
    fake.zip_files = vec![("NovaPad.app/Contents/Info.plist".into(), b"new".to_vec())];
    let (result, _) = install_on(&fake, mac_product(Some(TEAM_ID)), Os::Mac, Arch::Arm64);
    assert_eq!(result, Ok(()));
    assert!(!fake.called("attach_dmg"));
    assert!(fake.app_dirs[0].join("NovaPad.app/Contents/Info.plist").is_file());
    assert!(fake.temp_is_empty());
}

#[test]
fn refuses_a_mac_zip_with_an_entry_outside_its_folder() {
    let mut fake = Fake::new(mac_zip_yml(&sha512_b64(PAYLOAD)));
    fake.zip_files = vec![("../../Library/LaunchAgents/x.plist".into(), b"x".to_vec())];
    let (result, _) = install_on(&fake, mac_product(Some(TEAM_ID)), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::Install(_))), "{result:?}");
    assert!(!fake.called("extract_zip"));
}

#[test]
fn does_not_install_an_app_whose_signature_or_team_fails_and_detaches() {
    let mut fake = mac_fake();
    fake.app_signature = Err("TeamIdentifier ZZZZZ99999, expected ABCDE12345".into());
    let (result, _) = install_on(&fake, mac_product(Some(TEAM_ID)), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::Signature(_))), "{result:?}");
    assert!(entries(&fake.app_dirs[0]).is_empty(), "{:?}", entries(&fake.app_dirs[0]));
    assert!(fake.called("detach_dmg"));
    assert!(fake.temp_is_empty());
}

#[test]
fn refuses_a_dmg_without_exactly_one_app_and_detaches() {
    let mut fake = mac_fake();
    fake.dmg_app = None;
    let (result, _) = install_on(&fake, mac_product(Some(TEAM_ID)), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::Install(_))), "{result:?}");
    assert!(fake.called("detach_dmg"));
    assert!(fake.temp_is_empty());
}

#[test]
fn refuses_a_mount_point_outside_the_install_temp_folder() {
    let mut fake = mac_fake();
    fake.mount_outside = true;
    let (result, _) = install_on(&fake, mac_product(Some(TEAM_ID)), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::Install(_))), "{result:?}");
    assert!(!fake.called("copy_app"));
    assert!(fake.called("detach_dmg"));
}

#[test]
fn detaches_a_dmg_that_mounted_without_reporting_its_mount_point() {
    let mut fake = mac_fake();
    fake.mount_unreported = true;
    let (result, _) = install_on(&fake, mac_product(Some(TEAM_ID)), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::Install(_))), "{result:?}");
    assert!(!fake.called("copy_app"));
    assert!(fake.calls().contains(&"detach_dmg dmg.Ab12".to_string()), "{:?}", fake.calls());
    assert!(fake.temp_is_empty());
}

#[test]
fn installs_into_the_user_applications_folder_when_applications_is_not_writable() {
    let mut fake = mac_fake();
    // A file where the folder should be: nothing can be created inside it.
    let blocked = fake.root.path().join("blocked");
    fs::write(&blocked, b"").unwrap();
    fake.app_dirs[0] = blocked;
    let (result, _) = install_on(&fake, mac_product(Some(TEAM_ID)), Os::Mac, Arch::Arm64);
    assert_eq!(result, Ok(()));
    assert!(fake.app_dirs[1].join("NovaPad.app/Contents/Info.plist").is_file());
}

#[test]
fn replaces_an_installed_app_and_leaves_no_staging_folders() {
    let fake = mac_fake();
    write_file(&fake.app_dirs[0].join("NovaPad.app/Contents/old.txt"), b"old");
    let (result, _) = install_on(&fake, mac_product(Some(TEAM_ID)), Os::Mac, Arch::Arm64);
    assert_eq!(result, Ok(()));
    assert_eq!(entries(&fake.app_dirs[0]), vec!["NovaPad.app"]);
    assert!(!fake.app_dirs[0].join("NovaPad.app/Contents/old.txt").exists());
    assert!(fake.app_dirs[0].join("NovaPad.app/Contents/Info.plist").is_file());
}

#[test]
fn refuses_a_pkg_before_downloading() {
    let fake = Fake::new(format!("version: 1.0.0\nfiles:\n  - url: NovaPad.pkg\n    sha512: {}\n", sha512_b64(b"x")));
    let (result, _) = install_on(&fake, mac_product(Some(TEAM_ID)), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::Unsupported(_))), "{result:?}");
    assert!(!fake.called("download"));
}

#[test]
fn refuses_a_mac_product_without_team_id_before_any_download() {
    let fake = mac_fake();
    let (result, _) = install_on(&fake, mac_product(None), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::MissingData(ref what)) if what.contains("Team ID")), "{result:?}");
    assert!(fake.calls().is_empty());
}

#[test]
fn refuses_a_windows_product_without_publisher_before_any_download() {
    let fake = nsis_fake();
    let product = windows_product(ManifestFormat::Yaml, Some(ExeInstaller::Nsis), None, None);
    let (result, _) = install_on(&fake, product, Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::MissingData(ref what)) if what.contains("publisher")), "{result:?}");
    assert!(fake.calls().is_empty());
}

#[test]
fn refuses_a_windows_product_with_an_empty_signer_list_before_any_download() {
    let fake = nsis_fake();
    let product = windows_product(ManifestFormat::Yaml, Some(ExeInstaller::Nsis), Some(&[]), None);
    let (result, _) = install_on(&fake, product, Os::Windows, Arch::X64);
    assert!(matches!(result, Err(InstallError::MissingData(ref what)) if what.contains("publisher")), "{result:?}");
    assert!(fake.calls().is_empty());
}

// ---- macOS installs from a Sparkle appcast (NOV-188) ----

fn installed_version(dir: &Path, app: &str) -> String {
    let info = plist::Value::from_file(dir.join(app).join("Contents/Info.plist")).unwrap();
    let info = info.as_dictionary().unwrap();
    info.get("CFBundleShortVersionString").and_then(plist::Value::as_string).unwrap().to_owned()
}

#[test]
fn installs_an_appcast_zip_after_checking_its_signature_length_and_version() {
    let fake = appcast_fake("0.6.0");
    let (result, events) = install_on(&fake, appcast_product(Some(sparkle_public_key())), Os::Mac, Arch::Arm64);
    assert_eq!(result, Ok(()));
    assert!(fake.calls().contains(&"download https://r2.test/v0.6.0/NovaKey-macos.zip".to_string()));
    assert!(fake.calls().contains(&format!("verify_app {TEAM_ID} {BUNDLE_ID}")));
    assert_eq!(installed_version(&fake.app_dirs[0], "NovaKey.app"), "0.6.0");
    assert!(fake.temp_is_empty());
    assert_eq!(events.last(), Some(&Progress::Done));
}

/// An Info.plist shaped like the released apps' own: NovaKey
/// `Resources/Info.plist:13-22`, NovaClipboard `Resources/Info.plist:14-25`
/// (its `$(PRODUCT_NAME)` and bundle id as Xcode fills them in).
fn released_info_plist(bundle_id: &str, name: &str, version: &str) -> Vec<u8> {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>{bundle_id}</string><key>CFBundleName</key><string>{name}</string><key>CFBundleShortVersionString</key><string>{version}</string></dict></plist>"#
    )
    .into_bytes()
}

/// NOV-190: what an appcast install leaves on macOS is what detection reads.
/// NovaKey (zip) and NovaClipboard (dmg) are installed with their PRODUCTS
/// bundle id and Team ID pins (the Sparkle key and appcast host are the
/// test's), then the launcher's own
/// detection lists each one with its pinned bundle id and the appcast version,
/// the two things the card matches and compares.
#[test]
fn detection_finds_novakey_and_novaclipboard_where_their_appcast_install_puts_them() {
    for (slug, app, name) in [("novakey", "NovaKey.app", "NovaKey"), ("novaclipboard", "NovaClipboard.app", "NovaClipboard")] {
        let mut product = table_product(slug);
        let mut mac = product.mac.unwrap();
        mac.sparkle_key = Some(sparkle_public_key());
        mac.manifest_url = APPCAST_MANIFEST; // the fake's host (same-host rule)
        product.mac = Some(mac);
        let plist = released_info_plist(mac.bundle_id, name, "0.6.0");
        let fake = if slug == "novakey" {
            let mut fake = Fake::new(novakey_appcast("0.6.0", PAYLOAD));
            fake.zip_files = vec![(format!("{app}/Contents/Info.plist"), plist)];
            fake
        } else {
            let file = "NovaClipboard-0.6.0.dmg";
            let mut fake = Fake::new(appcast(&[appcast_item("0.6.0", file, PAYLOAD.len(), Some(&ed_signature(PAYLOAD)))]));
            fake.dmg_app = Some("NovaClipboard.app");
            fake.dmg_info_plist = plist;
            fake
        };

        let (result, events) = install_on(&fake, product, Os::Mac, Arch::Arm64);
        assert_eq!(result, Ok(()), "{slug}");
        assert_eq!(events.last(), Some(&Progress::Done), "{slug}");

        let found = crate::find_mac_apps(&fake.app_dirs, crate::folder_names, crate::read_info_plist);
        let path = fake.app_dirs[0].join(app).to_string_lossy().into_owned();
        assert_eq!(found, vec![(name.into(), "0.6.0".into(), path, mac.bundle_id.into())], "{slug}");
    }
}

#[test]
fn installs_an_appcast_dmg_after_checking_its_signature() {
    let mut fake = Fake::new(appcast(&[appcast_item(
        "0.6.0",
        "NovaClipboard-0.6.0.dmg",
        PAYLOAD.len(),
        Some(&ed_signature(PAYLOAD)),
    )]));
    fake.dmg_app = Some("NovaClipboard.app");
    fake.dmg_info_plist = info_plist(BUNDLE_ID, "0.6.0");
    let (result, _) = install_on(&fake, appcast_product(Some(sparkle_public_key())), Os::Mac, Arch::Arm64);
    assert_eq!(result, Ok(()));
    assert!(fake.called("detach_dmg"));
    assert_eq!(installed_version(&fake.app_dirs[0], "NovaClipboard.app"), "0.6.0");
}

#[test]
fn aborts_an_appcast_install_whose_signature_is_bad_and_deletes_the_download() {
    let mut fake = appcast_fake("0.6.0");
    // Same length, other bytes: only the signature can tell.
    fake.payload = b"INSTALLER BYTES".to_vec();
    let (result, _) = install_on(&fake, appcast_product(Some(sparkle_public_key())), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::Signature(_))), "{result:?}");
    assert!(!fake.called("list_zip") && !fake.called("extract_zip"), "{:?}", fake.calls());
    assert!(entries(&fake.app_dirs[0]).is_empty());
    assert!(fake.temp_is_empty());
}

#[test]
fn refuses_an_appcast_install_without_a_signature_before_downloading() {
    let fake = Fake::new(appcast(&[appcast_item("0.6.0", "NovaKey-macos.zip", PAYLOAD.len(), None)]));
    let (result, _) = install_on(&fake, appcast_product(Some(sparkle_public_key())), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::MissingData(_))), "{result:?}");
    assert!(!fake.called("download"), "{:?}", fake.calls());
}

#[test]
fn aborts_a_download_whose_size_is_not_the_appcast_length() {
    let mut fake = appcast_fake("0.6.0");
    fake.manifest = Ok(appcast(&[appcast_item(
        "0.6.0",
        "NovaKey-macos.zip",
        PAYLOAD.len() + 1,
        Some(&ed_signature(PAYLOAD)),
    )]));
    let (result, _) = install_on(&fake, appcast_product(Some(sparkle_public_key())), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::Download(ref what)) if what.contains("length")), "{result:?}");
    assert!(!fake.called("extract_zip"));
    assert!(fake.temp_is_empty());
}

#[test]
fn refuses_an_app_whose_version_is_not_the_appcast_version() {
    // A genuinely signed older build, offered under the new version number.
    let mut fake = appcast_fake("0.6.0");
    fake.zip_files = vec![("NovaKey.app/Contents/Info.plist".into(), info_plist(BUNDLE_ID, "0.5.0"))];
    let (result, _) = install_on(&fake, appcast_product(Some(sparkle_public_key())), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::Signature(ref what)) if what.contains("0.5.0")), "{result:?}");
    assert!(entries(&fake.app_dirs[0]).is_empty(), "{:?}", entries(&fake.app_dirs[0]));
    assert!(fake.temp_is_empty());
}

#[test]
fn refuses_an_appcast_version_older_than_the_installed_app_before_downloading() {
    let fake = appcast_fake("0.6.0");
    // Installed under another name, in the user's Applications folder.
    write_file(&fake.app_dirs[1].join("Nova Key.app/Contents/Info.plist"), &info_plist(BUNDLE_ID, "0.10.0"));
    let (result, _) = install_on(&fake, appcast_product(Some(sparkle_public_key())), Os::Mac, Arch::Arm64);
    assert_eq!(result, Err(InstallError::Downgrade { installed: "0.10.0".into(), offered: "0.6.0".into() }));
    assert!(!fake.called("download"), "{:?}", fake.calls());
    assert_eq!(installed_version(&fake.app_dirs[1], "Nova Key.app"), "0.10.0");
}

#[test]
fn updates_an_installed_app_older_than_or_equal_to_the_appcast_version() {
    for installed in ["0.5.9", "0.6.0", "0.6"] {
        let fake = appcast_fake("0.6.0");
        write_file(&fake.app_dirs[0].join("NovaKey.app/Contents/Info.plist"), &info_plist(BUNDLE_ID, installed));
        // Another app, newer and broken, is not looked at.
        write_file(&fake.app_dirs[0].join("Other.app/Contents/Info.plist"), &info_plist("com.other.app", "9.9.9"));
        write_file(&fake.app_dirs[0].join("Broken.app/Contents/Info.plist"), b"not a plist");
        let (result, _) = install_on(&fake, appcast_product(Some(sparkle_public_key())), Os::Mac, Arch::Arm64);
        assert_eq!(result, Ok(()), "{installed}");
        assert_eq!(installed_version(&fake.app_dirs[0], "NovaKey.app"), "0.6.0", "{installed}");
    }
}

#[test]
fn refuses_an_appcast_update_when_the_installed_version_cannot_be_compared() {
    let fake = appcast_fake("0.6.0");
    write_file(&fake.app_dirs[0].join("NovaKey.app/Contents/Info.plist"), &info_plist(BUNDLE_ID, "1.0 beta"));
    let (result, _) = install_on(&fake, appcast_product(Some(sparkle_public_key())), Os::Mac, Arch::Arm64);
    assert!(matches!(result, Err(InstallError::Install(ref what)) if what.contains("1.0 beta")), "{result:?}");
    assert!(!fake.called("download"), "{:?}", fake.calls());
}

// ---- Real Authenticode check (Windows only, no installer needed) ----

#[cfg(windows)]
#[test]
fn real_authenticode_check_refuses_an_unsigned_file() {
    let (_dir, path) = file_with(b"not a signed program");
    let result = RealSystem.verify_authenticode(&path, &[PUBLISHER]);
    assert!(result.is_err(), "{result:?}");
}
