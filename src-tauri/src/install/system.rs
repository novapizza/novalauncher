//! The real OS calls behind the `System` trait. Programs are started with
//! absolute paths and argument arrays, never through a shell. The macOS
//! commands compile on every OS (so the Windows build checks them too) and
//! are only called on macOS.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{Read, Write};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

use reqwest::Url;

use super::{RunError, System};

pub struct RealSystem;

/// A download ended because its progress callback asked to stop (cancel).
const STOPPED: &str = "stopped";

/// Whole-request limit of a GitHub release lookup: the changelog waits on it,
/// and the release link is shown instead once it runs out.
const GITHUB_TIMEOUT: Duration = Duration::from_secs(8);

const HDIUTIL: &str = "/usr/bin/hdiutil";
const DITTO: &str = "/usr/bin/ditto";
const CODESIGN: &str = "/usr/bin/codesign";
const SPCTL: &str = "/usr/sbin/spctl";
const ZIPINFO: &str = "/usr/bin/zipinfo";

/// Checks the `TeamIdentifier` and `Identifier` lines of `codesign -dv`
/// output against the pinned values.
pub fn check_signing_identity(output: &str, team_id: &str, bundle_id: &str) -> Result<(), String> {
    let value = |key: &str| {
        output
            .lines()
            .find_map(|line| line.trim().strip_prefix(key)?.strip_prefix('='))
            .map(str::trim)
    };
    match value("TeamIdentifier") {
        Some(found) if found == team_id => {}
        Some(found) => return Err(format!("signed by Team ID {found:?}, expected {team_id}")),
        None => return Err("codesign reported no Team ID".into()),
    }
    match value("Identifier") {
        Some(found) if found == bundle_id => Ok(()),
        Some(found) => Err(format!("bundle id {found:?}, expected {bundle_id}")),
        None => Err("codesign reported no bundle id".into()),
    }
}

/// The `codesign --verify` arguments for `app`, with a requirement (`-R`)
/// that the signature chains to Apple and its leaf certificate belongs to
/// `team_id` (NOV-187). The `-dv` text check alone would trust any signer
/// that writes the right Team ID. A leading `=` makes codesign read the
/// requirement as text, not a file. Team IDs are 10 upper-case letters or
/// digits; anything else is refused, so no value can change the requirement.
pub fn codesign_verify_args(app: &OsStr, team_id: &str) -> Result<Vec<OsString>, String> {
    let plain = |b: u8| b.is_ascii_uppercase() || b.is_ascii_digit();
    if team_id.len() != 10 || !team_id.bytes().all(plain) {
        return Err(format!("{team_id:?} is not an Apple Team ID"));
    }
    let requirement = format!(r#"=anchor apple generic and certificate leaf[subject.OU] = "{team_id}""#);
    let mut args: Vec<OsString> = ["--verify", "--deep", "--strict", "-R"].iter().map(OsString::from).collect();
    args.push(requirement.into());
    args.push(app.to_owned());
    Ok(args)
}

/// Checks the signer read from a trusted Authenticode signature against the
/// pinned names: it must equal one of them exactly, case included (no
/// substring, prefix or case-folded match). `None` is a signer that could
/// not be read.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn check_signer(signer: Option<&str>, publishers: &[&str]) -> Result<(), String> {
    match signer {
        Some(name) if publishers.contains(&name) => Ok(()),
        Some(name) => {
            let expected: Vec<String> = publishers.iter().map(|publisher| format!("{publisher:?}")).collect();
            Err(format!("signed by {name:?}, expected {}", expected.join(" or ")))
        }
        None => Err("could not read the signer".into()),
    }
}

/// An installer's exit status as the result of [`System::run`].
pub fn exit_result(status: ExitStatus) -> Result<(), RunError> {
    if status.success() {
        return Ok(());
    }
    Err(RunError { exit_code: status.code().map(i64::from), detail: format!("the installer ended with {status}") })
}

/// The first `mount-point` in `hdiutil attach -plist` output.
pub fn parse_mount_point(plist: &str) -> Option<PathBuf> {
    const KEY: &str = "<key>mount-point</key>";
    let start = plist.find(KEY)? + KEY.len();
    let value = plist[start..].trim_start().strip_prefix("<string>")?;
    let end = value.find("</string>")?;
    Some(PathBuf::from(&value[..end]))
}

fn client(timeout: Duration) -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(30))
        .timeout(timeout)
        .build()
        .map_err(|error| format!("could not start the HTTP client: {error}"))
}

fn get(url: &Url, timeout: Duration) -> Result<reqwest::blocking::Response, String> {
    client(timeout)?
        .get(url.clone())
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|error| error.to_string())
}

/// Runs a program and returns its stdout and stderr; fails on a non-zero exit.
fn output(program: &Path, args: &[&OsStr]) -> Result<(String, String), String> {
    let mut command = Command::new(program);
    command.args(args).stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: no console window flashes up for tar.exe.
        command.creation_flags(0x0800_0000);
    }
    let out = command.output().map_err(|error| format!("could not start {}: {error}", program.display()))?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    if !out.status.success() {
        return Err(format!("{} failed ({}): {}", program.display(), out.status, stderr.trim()));
    }
    Ok((stdout, stderr))
}

/// bsdtar, part of Windows since Windows 10 1803; it reads zip files.
fn tar(system: &RealSystem) -> PathBuf {
    system.system32().join("tar.exe")
}

impl System for RealSystem {
    fn fetch_text(&self, url: &Url, max_bytes: u64) -> Result<String, String> {
        let response = get(url, Duration::from_secs(30))?;
        let mut bytes = Vec::new();
        response.take(max_bytes + 1).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > max_bytes {
            return Err(format!("larger than {max_bytes} bytes"));
        }
        String::from_utf8(bytes).map_err(|_| "not UTF-8 text".to_string())
    }

    /// Unauthenticated (no token): a private repo answers 404 and the rate
    /// limit 403 or 429, and View Changelog then keeps the release link.
    fn fetch_github(&self, url: &Url, max_bytes: u64) -> Result<Option<String>, String> {
        let response = client(GITHUB_TIMEOUT)?
            .get(url.clone())
            // GitHub refuses API requests without a User-Agent.
            .header(reqwest::header::USER_AGENT, "novalauncher")
            .header(reqwest::header::ACCEPT, "application/vnd.github+json")
            .send()
            .map_err(|error| error.to_string())?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        let response = response.error_for_status().map_err(|error| error.to_string())?;
        let mut bytes = Vec::new();
        response.take(max_bytes + 1).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > max_bytes {
            return Err(format!("larger than {max_bytes} bytes"));
        }
        String::from_utf8(bytes).map(Some).map_err(|_| "not UTF-8 text".to_string())
    }

    fn download(
        &self,
        url: &Url,
        dest: &Path,
        max_bytes: u64,
        progress: &mut dyn FnMut(u64, Option<u64>) -> ControlFlow<()>,
    ) -> Result<(), String> {
        let mut response = get(url, Duration::from_secs(60 * 60))?;
        let total = response.content_length();
        if total.is_some_and(|total| total > max_bytes) {
            return Err(format!("larger than {max_bytes} bytes"));
        }
        let write_error = |error: std::io::Error| format!("could not write {}: {error}", dest.display());
        let mut file = fs::OpenOptions::new().write(true).create_new(true).open(dest).map_err(write_error)?;
        if progress(0, total).is_break() {
            return Err(STOPPED.into());
        }
        let mut done = 0u64;
        let mut buffer = vec![0u8; 64 * 1024];
        loop {
            let read = response.read(&mut buffer).map_err(|error| error.to_string())?;
            if read == 0 {
                break;
            }
            done += read as u64;
            if done > max_bytes {
                return Err(format!("larger than {max_bytes} bytes"));
            }
            file.write_all(&buffer[..read]).map_err(write_error)?;
            if progress(done, total).is_break() {
                return Err(STOPPED.into());
            }
        }
        file.sync_all().map_err(write_error)
    }

    fn now(&self) -> Instant {
        Instant::now()
    }

    fn temp_root(&self) -> PathBuf {
        std::env::temp_dir()
    }

    fn list_zip(&self, zip: &Path) -> Result<Vec<String>, String> {
        let (stdout, _) = if cfg!(windows) {
            output(&tar(self), &["-tf".as_ref(), zip.as_os_str()])?
        } else {
            output(Path::new(ZIPINFO), &["-1".as_ref(), zip.as_os_str()])?
        };
        Ok(stdout.lines().filter(|line| !line.is_empty()).map(str::to_owned).collect())
    }

    fn extract_zip(&self, zip: &Path, dest: &Path) -> Result<(), String> {
        if cfg!(windows) {
            output(&tar(self), &["-xf".as_ref(), zip.as_os_str(), "-C".as_ref(), dest.as_os_str()])?;
        } else {
            // ditto keeps the symlinks inside app bundles, which the signature covers.
            output(Path::new(DITTO), &["-x".as_ref(), "-k".as_ref(), zip.as_os_str(), dest.as_os_str()])?;
        }
        Ok(())
    }

    fn verify_authenticode(&self, file: &Path, publishers: &[&str]) -> Result<(), String> {
        #[cfg(windows)]
        return authenticode::verify(file, publishers);
        #[cfg(not(windows))]
        {
            let _ = (file, publishers);
            Err("Authenticode is only checked on Windows".into())
        }
    }

    fn system32(&self) -> PathBuf {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| OsString::from(r"C:\Windows"));
        PathBuf::from(root).join("System32")
    }

    fn run(&self, program: &Path, args: &[OsString]) -> Result<(), RunError> {
        let status = Command::new(program).args(args).stdin(Stdio::null()).status().map_err(|error| RunError {
            exit_code: None,
            detail: format!("could not start {}: {error}", program.display()),
        })?;
        exit_result(status)
    }

    fn programs_dir(&self) -> Result<PathBuf, String> {
        std::env::var_os("LOCALAPPDATA")
            .map(|local| PathBuf::from(local).join("Programs"))
            .ok_or_else(|| "LOCALAPPDATA is not set".into())
    }

    fn attach_dmg(&self, dmg: &Path, mount_root: &Path) -> Result<PathBuf, String> {
        let args: [&OsStr; 8] = [
            "attach".as_ref(),
            "-nobrowse".as_ref(),
            "-readonly".as_ref(),
            "-noautoopen".as_ref(),
            "-mountrandom".as_ref(),
            mount_root.as_os_str(),
            "-plist".as_ref(),
            dmg.as_os_str(),
        ];
        let (stdout, _) = output(Path::new(HDIUTIL), &args)?;
        parse_mount_point(&stdout).ok_or_else(|| "hdiutil reported no mount point".into())
    }

    fn detach_dmg(&self, mount: &Path) -> Result<(), String> {
        output(Path::new(HDIUTIL), &["detach".as_ref(), mount.as_os_str()])
            .or_else(|_| output(Path::new(HDIUTIL), &["detach".as_ref(), "-force".as_ref(), mount.as_os_str()]))
            .map(|_| ())
    }

    fn copy_app(&self, app: &Path, dest: &Path) -> Result<(), String> {
        output(Path::new(DITTO), &[app.as_os_str(), dest.as_os_str()]).map(|_| ())
    }

    fn verify_app(&self, app: &Path, team_id: &str, bundle_id: &str) -> Result<(), String> {
        let app = app.as_os_str();
        let verify = codesign_verify_args(app, team_id)?;
        output(Path::new(CODESIGN), &verify.iter().map(OsString::as_os_str).collect::<Vec<_>>())?;
        // codesign -dv writes its details to stderr.
        let (_, details) = output(Path::new(CODESIGN), &["-dv".as_ref(), "--verbose=2".as_ref(), app])?;
        check_signing_identity(&details, team_id, bundle_id)?;
        output(Path::new(SPCTL), &["--assess".as_ref(), "--type".as_ref(), "execute".as_ref(), app])
            .map(|_| ())
            .map_err(|error| format!("Gatekeeper refused the app: {error}"))
    }

    fn mac_app_dirs(&self) -> Vec<PathBuf> {
        mac_app_folders(std::env::var_os("HOME").as_deref())
    }
}

/// The Applications folders macOS apps are installed in, first writable wins:
/// for all users, then this user's under `home` (`$HOME`). The one rule for
/// both the install engine and installed-app detection (main.rs), so an app
/// is never placed where detection does not look (NOV-190). HOME comes from
/// the environment: a relative or empty one would point into the current
/// folder, so only a rooted path is used.
pub fn mac_app_folders(home: Option<&OsStr>) -> Vec<PathBuf> {
    let mut dirs = vec![PathBuf::from("/Applications")];
    if let Some(home) = home.map(Path::new).filter(|home| home.has_root()) {
        dirs.push(home.join("Applications"));
    }
    dirs
}

/// Authenticode with WinVerifyTrust, then the signer's name from the
/// verified chain (NOV-066: only a return value of 0 means trusted).
#[cfg(windows)]
mod authenticode {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    use windows_sys::Win32::Foundation::{HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Security::Cryptography::{CertGetNameStringW, CERT_NAME_SIMPLE_DISPLAY_TYPE};
    use windows_sys::Win32::Security::WinTrust::{
        WTHelperGetProvSignerFromChain, WTHelperProvDataFromStateData, WinVerifyTrust,
        WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_DATA_0, WINTRUST_FILE_INFO, WTD_CHOICE_FILE,
        WTD_REVOKE_WHOLECHAIN, WTD_STATEACTION_CLOSE, WTD_STATEACTION_VERIFY, WTD_UI_NONE,
    };

    pub fn verify(file: &Path, publishers: &[&str]) -> Result<(), String> {
        let path: Vec<u16> = file.as_os_str().encode_wide().chain(Some(0)).collect();
        // SAFETY: plain C structs of integers and pointers; all-zero is their
        // documented empty state, and the needed fields are set below.
        let mut file_info: WINTRUST_FILE_INFO = unsafe { std::mem::zeroed() };
        file_info.cbStruct = size_of::<WINTRUST_FILE_INFO>() as u32;
        file_info.pcwszFilePath = path.as_ptr();
        let mut data: WINTRUST_DATA = unsafe { std::mem::zeroed() };
        data.cbStruct = size_of::<WINTRUST_DATA>() as u32;
        data.dwUIChoice = WTD_UI_NONE;
        data.fdwRevocationChecks = WTD_REVOKE_WHOLECHAIN;
        data.dwUnionChoice = WTD_CHOICE_FILE;
        data.Anonymous = WINTRUST_DATA_0 { pFile: &mut file_info };
        data.dwStateAction = WTD_STATEACTION_VERIFY;
        let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
        // SAFETY: `data` and `file_info` outlive both calls; `path` is NUL-terminated.
        let status = unsafe {
            WinVerifyTrust(INVALID_HANDLE_VALUE as _, &mut action, &mut data as *mut WINTRUST_DATA as *mut c_void)
        };
        let signer = if status == 0 { signer_name(data.hWVTStateData) } else { None };
        data.dwStateAction = WTD_STATEACTION_CLOSE;
        // SAFETY: releases the state the verify call allocated.
        unsafe {
            WinVerifyTrust(INVALID_HANDLE_VALUE as _, &mut action, &mut data as *mut WINTRUST_DATA as *mut c_void)
        };
        if status != 0 {
            return Err(format!("no trusted signature (WinVerifyTrust 0x{:08X})", status as u32));
        }
        super::check_signer(signer.as_deref(), publishers)
    }

    /// Simple display name of the leaf certificate of the first signer.
    fn signer_name(state: HANDLE) -> Option<String> {
        // SAFETY: `state` comes from a successful WTD_STATEACTION_VERIFY call
        // and is still open; every pointer is checked before use.
        unsafe {
            let provider = WTHelperProvDataFromStateData(state);
            if provider.is_null() {
                return None;
            }
            let signer = WTHelperGetProvSignerFromChain(provider, 0, 0, 0);
            if signer.is_null() || (*signer).csCertChain == 0 || (*signer).pasCertChain.is_null() {
                return None;
            }
            let cert = (*(*signer).pasCertChain).pCert;
            if cert.is_null() {
                return None;
            }
            let none = std::ptr::null();
            let length = CertGetNameStringW(cert, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, none, std::ptr::null_mut(), 0);
            if length <= 1 {
                return None;
            }
            let mut name = vec![0u16; length as usize];
            CertGetNameStringW(cert, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, none, name.as_mut_ptr(), length);
            Some(String::from_utf16_lossy(&name[..length as usize - 1]))
        }
    }
}
