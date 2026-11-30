//! The real OS calls behind the `System` trait. Skeleton: added in the next commit.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use reqwest::Url;

use super::System;

pub struct RealSystem;

/// Checks the Team ID and signing identifier in `codesign -dv` output.
pub fn check_signing_identity(_output: &str, _team_id: &str, _bundle_id: &str) -> Result<(), String> {
    todo!("NOV-071")
}

/// The mount point from `hdiutil attach -plist` output.
pub fn parse_mount_point(_plist: &str) -> Option<PathBuf> {
    todo!("NOV-071")
}

impl System for RealSystem {
    fn fetch_text(&self, _url: &Url, _max_bytes: u64) -> Result<String, String> {
        todo!("NOV-071")
    }
    fn download(
        &self,
        _url: &Url,
        _dest: &Path,
        _max_bytes: u64,
        _progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<(), String> {
        todo!("NOV-071")
    }
    fn temp_root(&self) -> PathBuf {
        todo!("NOV-071")
    }
    fn list_zip(&self, _zip: &Path) -> Result<Vec<String>, String> {
        todo!("NOV-071")
    }
    fn extract_zip(&self, _zip: &Path, _dest: &Path) -> Result<(), String> {
        todo!("NOV-071")
    }
    fn verify_authenticode(&self, _file: &Path, _publisher: &str) -> Result<(), String> {
        todo!("NOV-071")
    }
    fn system32(&self) -> PathBuf {
        todo!("NOV-071")
    }
    fn run(&self, _program: &Path, _args: &[OsString]) -> Result<(), String> {
        todo!("NOV-071")
    }
    fn programs_dir(&self) -> Result<PathBuf, String> {
        todo!("NOV-071")
    }
    fn attach_dmg(&self, _dmg: &Path, _mount_root: &Path) -> Result<PathBuf, String> {
        todo!("NOV-071")
    }
    fn detach_dmg(&self, _mount: &Path) -> Result<(), String> {
        todo!("NOV-071")
    }
    fn copy_app(&self, _app: &Path, _dest: &Path) -> Result<(), String> {
        todo!("NOV-071")
    }
    fn verify_app(&self, _app: &Path, _team_id: &str, _bundle_id: &str) -> Result<(), String> {
        todo!("NOV-071")
    }
    fn mac_app_dirs(&self) -> Vec<PathBuf> {
        todo!("NOV-071")
    }
}
