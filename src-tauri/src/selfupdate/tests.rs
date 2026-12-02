use std::path::{Path, PathBuf};

use semver::Version;
use serde_json::json;
use tauri_plugin_updater::RemoteRelease;

use super::{feed_settings, is_newer, mac_bundle_of, plugin_config, Machine, Offer, State};

fn version(text: &str) -> Version {
    Version::parse(text).unwrap()
}

const PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHBsYWNlaG9sZGVyIGtleQ==";

// --- feed settings (build-time values) ---

#[test]
fn a_build_without_feed_url_or_key_has_no_feed() {
    for (url, key) in [
        (None, None),
        (None, Some(PUBKEY)),
        (Some("https://updates.example.com/latest.json"), None),
        (Some("  "), Some(PUBKEY)),
        (Some("https://updates.example.com/latest.json"), Some(" \n")),
    ] {
        assert_eq!(feed_settings(url, key), Ok(None), "{url:?} {key:?}");
    }
}

#[test]
fn a_build_with_an_https_feed_and_a_key_has_a_feed() {
    let feed = feed_settings(Some(" https://updates.example.com/latest.json\n"), Some(&format!(" {PUBKEY}\n")))
        .unwrap()
        .unwrap();
    assert_eq!(feed.url, "https://updates.example.com/latest.json");
    assert_eq!(feed.pubkey, PUBKEY);
}

#[test]
fn refuses_a_feed_url_that_is_not_https() {
    for url in ["http://updates.example.com/latest.json", "file:///C:/latest.json", "updates.example.com/latest.json"] {
        let error = feed_settings(Some(url), Some(PUBKEY)).unwrap_err();
        assert!(error.contains("https"), "{url}: {error}");
    }
}

#[test]
fn the_plugin_accepts_the_config_built_from_the_feed() {
    let feed = feed_settings(Some("https://updates.example.com/latest.json"), Some(PUBKEY)).unwrap().unwrap();
    let config: tauri_plugin_updater::Config = serde_json::from_value(plugin_config(&feed)).unwrap();
    assert_eq!(config.pubkey, PUBKEY);
    assert_eq!(config.endpoints.len(), 1);
    assert_eq!(config.endpoints[0].as_str(), "https://updates.example.com/latest.json");
    assert!(!config.dangerous_insecure_transport_protocol);
    assert!(!config.allow_downgrades);
}

// --- macOS: only an app bundle updates itself ---

#[test]
fn finds_the_app_bundle_a_mac_executable_runs_from() {
    assert_eq!(
        mac_bundle_of(Path::new("/Applications/NovaLauncher.app/Contents/MacOS/novalauncher")),
        Some(PathBuf::from("/Applications/NovaLauncher.app"))
    );
}

#[test]
fn a_mac_executable_outside_an_app_bundle_has_none() {
    for exe in [
        "/Users/ana/novalauncher/src-tauri/target/release/novalauncher",
        "/Applications/NovaLauncher.app/Contents/MacOS/tools/novalauncher",
        "/Applications/NovaLauncher/Contents/MacOS/novalauncher",
        "/Contents/MacOS/novalauncher",
        "novalauncher",
    ] {
        assert_eq!(mac_bundle_of(Path::new(exe)), None, "{exe}");
    }
}

// --- version comparison ---

#[test]
fn a_higher_version_is_newer() {
    assert!(is_newer(&version("0.1.0"), &version("0.1.1")));
    assert!(is_newer(&version("0.1.9"), &version("0.2.0")));
    assert!(is_newer(&version("0.9.0"), &version("1.0.0")));
    assert!(is_newer(&version("1.2.3"), &version("1.10.0")));
}

#[test]
fn the_same_or_a_lower_version_is_not_newer() {
    assert!(!is_newer(&version("0.2.0"), &version("0.2.0")));
    assert!(!is_newer(&version("0.2.0"), &version("0.1.9")));
    assert!(!is_newer(&version("1.0.0"), &version("0.99.99")));
}

#[test]
fn a_pre_release_is_older_than_its_release() {
    assert!(is_newer(&version("1.0.0-beta.1"), &version("1.0.0")));
    assert!(!is_newer(&version("1.0.0"), &version("1.0.0-beta.2")));
    assert!(is_newer(&version("1.0.0-beta.1"), &version("1.0.0-beta.2")));
}

#[test]
fn build_metadata_alone_is_not_an_update() {
    assert!(!is_newer(&version("1.0.0+a"), &version("1.0.0+b")));
    assert!(!is_newer(&version("1.0.0"), &version("1.0.0+ci.7")));
}

// --- feed format (README "Launcher self-update") ---

fn sample_feed() -> serde_json::Value {
    json!({
        "version": "0.2.0",
        "notes": "NovaLauncher 0.2.0",
        "pub_date": "2026-12-02T10:00:00Z",
        "platforms": {
            "windows-x86_64": {
                "url": "https://updates.example.com/NovaLauncher_0.2.0_x64-setup.exe",
                "signature": "c2lnLXdpbg=="
            },
            "darwin-aarch64": {
                "url": "https://updates.example.com/NovaLauncher_0.2.0_universal.app.tar.gz",
                "signature": "c2lnLW1hYw=="
            },
            "darwin-x86_64": {
                "url": "https://updates.example.com/NovaLauncher_0.2.0_universal.app.tar.gz",
                "signature": "c2lnLW1hYw=="
            }
        }
    })
}

#[test]
fn the_documented_feed_parses_with_a_package_for_each_platform() {
    let release: RemoteRelease = serde_json::from_value(sample_feed()).unwrap();
    assert_eq!(release.version, version("0.2.0"));
    assert_eq!(release.notes.as_deref(), Some("NovaLauncher 0.2.0"));
    assert!(release.pub_date.is_some());
    for target in ["windows-x86_64", "darwin-aarch64", "darwin-x86_64"] {
        assert!(release.download_url(target).unwrap().as_str().starts_with("https://updates.example.com/"));
        assert!(!release.signature(target).unwrap().is_empty());
    }
    assert!(release.download_url("linux-x86_64").is_err());
}

#[test]
fn a_feed_without_a_valid_version_is_refused() {
    let mut feed = sample_feed();
    feed.as_object_mut().unwrap().remove("version");
    assert!(serde_json::from_value::<RemoteRelease>(feed).is_err());

    let mut feed = sample_feed();
    feed["version"] = json!("latest");
    assert!(serde_json::from_value::<RemoteRelease>(feed).is_err());
}

#[test]
fn a_feed_entry_without_a_signature_is_refused() {
    let mut feed = sample_feed();
    feed["platforms"]["windows-x86_64"].as_object_mut().unwrap().remove("signature");
    assert!(serde_json::from_value::<RemoteRelease>(feed).is_err());
}

// --- state machine ---

#[derive(Clone, Debug, PartialEq)]
struct FakeOffer(&'static str, Option<&'static str>);

impl Offer for FakeOffer {
    fn version(&self) -> &str {
        self.0
    }
    fn notes(&self) -> Option<&str> {
        self.1
    }
}

const NEW: FakeOffer = FakeOffer("0.2.0", Some("Faster start"));

fn checked(found: Result<Option<FakeOffer>, String>) -> Machine<FakeOffer> {
    let mut machine = Machine::new(true);
    assert!(machine.begin_check());
    machine.finish_check(found);
    machine
}

fn downloaded() -> Machine<FakeOffer> {
    let mut machine = checked(Ok(Some(NEW)));
    machine.begin_download().unwrap();
    machine.finish_download("0.2.0", Ok(vec![1, 2, 3])).unwrap();
    machine
}

#[test]
fn a_build_without_a_feed_reports_not_configured_and_never_checks() {
    let mut machine = Machine::<FakeOffer>::new(false);
    assert_eq!(machine.state(), &State::Unconfigured);
    assert!(!machine.begin_check());
    assert_eq!(machine.state(), &State::Unconfigured);
    assert!(machine.begin_download().unwrap_err().contains("no update feed"));
    assert!(machine.begin_install(false).unwrap_err().contains("no update feed"));
}

#[test]
fn a_configured_build_starts_idle_then_checks() {
    let mut machine = Machine::<FakeOffer>::new(true);
    assert_eq!(machine.state(), &State::Idle);
    assert!(machine.begin_check());
    assert_eq!(machine.state(), &State::Checking);
}

#[test]
fn a_check_that_finds_nothing_is_up_to_date() {
    assert_eq!(checked(Ok(None)).state(), &State::UpToDate);
}

#[test]
fn a_check_that_finds_a_release_offers_its_version_and_notes() {
    assert_eq!(
        checked(Ok(Some(NEW))).state(),
        &State::Available { version: "0.2.0".into(), notes: Some("Faster start".into()) }
    );
}

#[test]
fn an_unreachable_feed_ends_in_an_error_state_and_can_be_checked_again() {
    let mut machine = checked(Err("error sending request for url (https://updates.example.com/latest.json)".into()));
    assert_eq!(
        machine.state(),
        &State::Error {
            message: "Could not check for launcher updates: error sending request for url (https://updates.example.com/latest.json)"
                .into()
        }
    );
    assert!(machine.begin_check());
    machine.finish_check(Ok(None));
    assert_eq!(machine.state(), &State::UpToDate);
}

#[test]
fn a_second_check_while_one_runs_is_not_started() {
    let mut machine = Machine::<FakeOffer>::new(true);
    assert!(machine.begin_check());
    assert!(!machine.begin_check());
}

#[test]
fn nothing_to_download_or_install_before_a_release_is_found() {
    for mut machine in [Machine::<FakeOffer>::new(true), checked(Ok(None)), checked(Err("offline".into()))] {
        assert!(machine.begin_download().unwrap_err().contains("No launcher update"));
        assert!(machine.begin_install(false).unwrap_err().contains("No launcher update"));
    }
}

#[test]
fn a_download_reports_progress_then_is_ready() {
    let mut machine = checked(Ok(Some(NEW)));
    assert_eq!(machine.begin_download().unwrap(), Some(NEW));
    assert_eq!(
        machine.state(),
        &State::Downloading { version: "0.2.0".into(), downloaded: 0, total: None }
    );
    assert!(machine.progress(250, Some(1000)));
    assert_eq!(
        machine.state(),
        &State::Downloading { version: "0.2.0".into(), downloaded: 250, total: Some(1000) }
    );
    machine.finish_download("0.2.0", Ok(vec![1, 2, 3])).unwrap();
    assert_eq!(machine.state(), &State::Ready { version: "0.2.0".into() });
}

#[test]
fn progress_is_reported_when_the_whole_percent_changes() {
    let mut machine = checked(Ok(Some(NEW)));
    machine.begin_download().unwrap();
    assert!(machine.progress(10, Some(1000))); // 1%
    assert!(!machine.progress(5, Some(1000))); // still 1%
    assert!(machine.progress(5, Some(1000))); // 2%
}

#[test]
fn progress_without_a_size_is_reported_each_mebibyte() {
    let mut machine = checked(Ok(Some(NEW)));
    machine.begin_download().unwrap();
    assert!(!machine.progress(512 * 1024, None));
    assert!(machine.progress(512 * 1024, None));
    assert!(!machine.progress(1, None));
}

#[test]
fn a_second_download_while_one_runs_is_refused() {
    let mut machine = checked(Ok(Some(NEW)));
    machine.begin_download().unwrap();
    assert!(machine.begin_download().unwrap_err().contains("already"));
    assert!(machine.begin_install(false).unwrap_err().contains("already"));
    assert!(!machine.begin_check());
}

#[test]
fn a_finished_download_is_not_downloaded_again() {
    let mut machine = downloaded();
    assert_eq!(machine.begin_download().unwrap(), None);
    assert_eq!(machine.state(), &State::Ready { version: "0.2.0".into() });
}

#[test]
fn a_failed_download_ends_in_an_error_and_can_be_retried() {
    let mut machine = checked(Ok(Some(NEW)));
    machine.begin_download().unwrap();
    let error = machine.finish_download("0.2.0", Err("signature verification failed".into())).unwrap_err();
    assert_eq!(error, "Could not download the launcher update: signature verification failed");
    assert_eq!(machine.state(), &State::Error { message: error });
    assert_eq!(machine.begin_download().unwrap(), Some(NEW));
}

#[test]
fn a_recheck_keeps_the_download_of_the_same_version() {
    let mut machine = downloaded();
    assert!(machine.begin_check());
    machine.finish_check(Ok(Some(NEW)));
    assert_eq!(machine.state(), &State::Ready { version: "0.2.0".into() });
    assert_eq!(machine.begin_install(false).unwrap(), (NEW, Some(vec![1, 2, 3])));
}

#[test]
fn a_recheck_that_finds_a_newer_release_drops_the_old_download() {
    let mut machine = downloaded();
    assert!(machine.begin_check());
    let newer = FakeOffer("0.3.0", None);
    machine.finish_check(Ok(Some(newer.clone())));
    assert_eq!(machine.state(), &State::Available { version: "0.3.0".into(), notes: None });
    assert_eq!(machine.begin_install(false).unwrap(), (newer, None));
}

#[test]
fn a_recheck_that_fails_keeps_the_download() {
    let mut machine = downloaded();
    assert!(machine.begin_check());
    machine.finish_check(Err("offline".into()));
    assert!(matches!(machine.state(), State::Error { .. }));
    assert_eq!(machine.begin_install(false).unwrap(), (NEW, Some(vec![1, 2, 3])));
}

#[test]
fn installs_a_downloaded_update() {
    let mut machine = downloaded();
    assert_eq!(machine.begin_install(false).unwrap(), (NEW, Some(vec![1, 2, 3])));
    assert_eq!(machine.state(), &State::Installing { version: "0.2.0".into() });
}

#[test]
fn installs_an_update_not_yet_downloaded_by_downloading_it_first() {
    let mut machine = checked(Ok(Some(NEW)));
    assert_eq!(machine.begin_install(false).unwrap(), (NEW, None));
    assert_eq!(machine.state(), &State::Installing { version: "0.2.0".into() });
}

#[test]
fn does_not_install_while_a_nova_app_installs() {
    let mut machine = downloaded();
    let error = machine.begin_install(true).unwrap_err();
    assert!(error.contains("app is installing"), "{error}");
    assert_eq!(machine.state(), &State::Ready { version: "0.2.0".into() });
}

#[test]
fn a_running_nova_app_install_is_seen_by_the_launcher_update() {
    let _installing = crate::install::begin("selfupdate-guard-test").unwrap();
    assert!(crate::install::any_running());
}

#[test]
fn a_failed_install_ends_in_an_error_and_keeps_the_update() {
    let mut machine = downloaded();
    let (offer, bytes) = machine.begin_install(false).unwrap();
    let error = machine.install_failed(offer, bytes, "the installer could not start".into());
    assert_eq!(error, "Could not install the launcher update: the installer could not start");
    assert_eq!(machine.state(), &State::Error { message: error });
    assert_eq!(machine.begin_install(false).unwrap(), (NEW, Some(vec![1, 2, 3])));
}

#[test]
fn a_download_after_a_failed_install_is_ready_again_without_downloading() {
    let mut machine = downloaded();
    let (offer, bytes) = machine.begin_install(false).unwrap();
    machine.install_failed(offer, bytes, "the installer could not start".into());
    assert_eq!(machine.begin_download().unwrap(), None);
    assert_eq!(machine.state(), &State::Ready { version: "0.2.0".into() });
}

#[test]
fn a_download_after_a_failed_recheck_is_ready_again_without_downloading() {
    let mut machine = downloaded();
    assert!(machine.begin_check());
    machine.finish_check(Err("offline".into()));
    assert_eq!(machine.begin_download().unwrap(), None);
    assert_eq!(machine.state(), &State::Ready { version: "0.2.0".into() });
}

// --- what the UI receives ---

#[test]
fn each_state_has_a_payload_for_the_ui() {
    let cases = [
        (State::Unconfigured, json!({ "state": "unconfigured", "currentVersion": "0.1.0" })),
        (State::Idle, json!({ "state": "idle", "currentVersion": "0.1.0" })),
        (State::Checking, json!({ "state": "checking", "currentVersion": "0.1.0" })),
        (State::UpToDate, json!({ "state": "upToDate", "currentVersion": "0.1.0" })),
        (
            State::Available { version: "0.2.0".into(), notes: Some("Faster start".into()) },
            json!({ "state": "available", "currentVersion": "0.1.0", "version": "0.2.0", "notes": "Faster start" }),
        ),
        (
            State::Available { version: "0.2.0".into(), notes: None },
            json!({ "state": "available", "currentVersion": "0.1.0", "version": "0.2.0", "notes": null }),
        ),
        (
            State::Downloading { version: "0.2.0".into(), downloaded: 250, total: Some(1000) },
            json!({
                "state": "downloading", "currentVersion": "0.1.0", "version": "0.2.0",
                "percent": 25, "downloadedBytes": 250, "totalBytes": 1000
            }),
        ),
        (
            State::Downloading { version: "0.2.0".into(), downloaded: 250, total: None },
            json!({
                "state": "downloading", "currentVersion": "0.1.0", "version": "0.2.0",
                "percent": null, "downloadedBytes": 250, "totalBytes": null
            }),
        ),
        (
            State::Ready { version: "0.2.0".into() },
            json!({ "state": "ready", "currentVersion": "0.1.0", "version": "0.2.0" }),
        ),
        (
            State::Installing { version: "0.2.0".into() },
            json!({ "state": "installing", "currentVersion": "0.1.0", "version": "0.2.0" }),
        ),
        (
            State::Error { message: "offline".into() },
            json!({ "state": "error", "currentVersion": "0.1.0", "message": "offline" }),
        ),
    ];
    for (state, payload) in cases {
        assert_eq!(state.payload("0.1.0"), payload, "{state:?}");
    }
}

#[test]
fn the_percent_never_passes_100() {
    let state = State::Downloading { version: "0.2.0".into(), downloaded: 1500, total: Some(1000) };
    assert_eq!(state.payload("0.1.0")["percent"], json!(100));
    let state = State::Downloading { version: "0.2.0".into(), downloaded: 0, total: Some(0) };
    assert_eq!(state.payload("0.1.0")["percent"], json!(null));
}
