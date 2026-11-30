//! Install engine (NOV-071): installs a Nova product from its release manifest,
//! following the manifest-driven design of NOV-066 (Windows) and NOV-070 (macOS).
//!
//! Skeleton: the behavior is added in the next commit.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use reqwest::Url;

mod system;
#[cfg(test)]
mod tests;

pub use system::RealSystem;

pub const PROGRESS_EVENT: &str = "install-progress";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Progress {
    Downloading { percent: Option<u8> },
    Verifying,
    Installing,
    Done,
    Error(String),
}

impl Progress {
    pub fn payload(&self, _product_id: &str) -> serde_json::Value {
        todo!("NOV-071")
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InstallError {
    UnknownProduct(String),
    Busy(String),
    NoRelease(String),
    MissingData(String),
    Unsupported(String),
    BadUrl(String),
    BadFileName(String),
    Manifest(String),
    Download(String),
    HashMismatch,
    Signature(String),
    Install(String),
}

impl std::fmt::Display for InstallError {
    fn fmt(&self, _f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        todo!("NOV-071")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Os {
    Windows,
    Mac,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Arch {
    X64,
    Arm64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ManifestFormat {
    Yaml,
    Json,
    Appcast,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExeInstaller {
    Nsis,
}

#[derive(Clone, Copy, Debug)]
pub struct Portable {
    pub folder: &'static str,
    pub exe: &'static str,
}

#[derive(Clone, Copy, Debug)]
pub struct WindowsRelease {
    pub manifest_url: &'static str,
    pub format: ManifestFormat,
    pub exe_installer: Option<ExeInstaller>,
    pub publisher: Option<&'static str>,
    pub portable: Option<Portable>,
}

#[derive(Clone, Copy, Debug)]
pub struct MacRelease {
    pub manifest_url: &'static str,
    pub format: ManifestFormat,
    pub bundle_id: &'static str,
    pub team_id: Option<&'static str>,
}

#[derive(Clone, Copy, Debug)]
pub struct Product {
    pub slug: &'static str,
    pub windows: Option<WindowsRelease>,
    pub mac: Option<MacRelease>,
}

pub const PRODUCTS: &[Product] = &[];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Hash {
    Sha512(Vec<u8>),
    Sha256(Vec<u8>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Asset {
    pub url: Url,
    pub file_name: String,
    pub hash: Hash,
}

pub trait System {
    fn fetch_text(&self, url: &Url, max_bytes: u64) -> Result<String, String>;
    fn download(
        &self,
        url: &Url,
        dest: &Path,
        max_bytes: u64,
        progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<(), String>;
    fn temp_root(&self) -> PathBuf;
    fn list_zip(&self, zip: &Path) -> Result<Vec<String>, String>;
    fn extract_zip(&self, zip: &Path, dest: &Path) -> Result<(), String>;
    fn verify_authenticode(&self, file: &Path, publisher: &str) -> Result<(), String>;
    fn system32(&self) -> PathBuf;
    fn run(&self, program: &Path, args: &[OsString]) -> Result<(), String>;
    fn programs_dir(&self) -> Result<PathBuf, String>;
    fn attach_dmg(&self, dmg: &Path, mount_root: &Path) -> Result<PathBuf, String>;
    fn detach_dmg(&self, mount: &Path) -> Result<(), String>;
    fn copy_app(&self, app: &Path, dest: &Path) -> Result<(), String>;
    fn verify_app(&self, app: &Path, team_id: &str, bundle_id: &str) -> Result<(), String>;
    fn mac_app_dirs(&self) -> Vec<PathBuf>;
}

pub fn parse_manifest(
    _text: &str,
    _format: ManifestFormat,
    _os: Os,
    _arch: Arch,
    _manifest_url: &Url,
) -> Result<Asset, InstallError> {
    todo!("NOV-071")
}

pub fn verify_hash(_file: &Path, _expected: &Hash) -> Result<(), InstallError> {
    todo!("NOV-071")
}

pub fn is_safe_archive_entry(_entry: &str) -> bool {
    todo!("NOV-071")
}

pub fn installer_command(
    _exe_installer: Option<ExeInstaller>,
    _file: &Path,
    _system32: &Path,
) -> Result<(PathBuf, Vec<OsString>), InstallError> {
    todo!("NOV-071")
}

pub struct InFlight(());

pub fn begin(_slug: &str) -> Result<InFlight, InstallError> {
    todo!("NOV-071")
}

pub fn run_install(
    _products: &[Product],
    _product_id: &str,
    _os: Os,
    _arch: Arch,
    _system: &dyn System,
    _report: &mut dyn FnMut(Progress),
) -> Result<(), InstallError> {
    todo!("NOV-071")
}
