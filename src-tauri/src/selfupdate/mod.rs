//! Launcher self-update (NOV-161). Skeleton.

#![allow(dead_code, unused_variables)]

use semver::Version;

#[cfg(test)]
mod tests;

#[derive(Debug, PartialEq, Eq)]
pub struct FeedSettings {
    pub url: String,
    pub pubkey: String,
}

pub fn feed_settings(url: Option<&str>, pubkey: Option<&str>) -> Result<Option<FeedSettings>, String> {
    todo!()
}

pub fn plugin_config(feed: &FeedSettings) -> serde_json::Value {
    todo!()
}

pub fn is_newer(current: &Version, remote: &Version) -> bool {
    todo!()
}

pub trait Offer: Clone {
    fn version(&self) -> &str;
    fn notes(&self) -> Option<&str>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    Unconfigured,
    Idle,
    Checking,
    UpToDate,
    Available { version: String, notes: Option<String> },
    Downloading { version: String, downloaded: u64, total: Option<u64> },
    Ready { version: String },
    Installing { version: String },
    Error { message: String },
}

impl State {
    pub fn payload(&self, current_version: &str) -> serde_json::Value {
        todo!()
    }
}

pub struct Machine<P: Offer> {
    state: State,
    pending: Option<P>,
    bytes: Option<Vec<u8>>,
}

impl<P: Offer> Machine<P> {
    pub fn new(configured: bool) -> Self {
        todo!()
    }
    pub fn state(&self) -> &State {
        &self.state
    }
    pub fn begin_check(&mut self) -> bool {
        todo!()
    }
    pub fn finish_check(&mut self, found: Result<Option<P>, String>) {
        todo!()
    }
    pub fn begin_download(&mut self) -> Result<Option<P>, String> {
        todo!()
    }
    pub fn progress(&mut self, chunk: u64, total: Option<u64>) -> bool {
        todo!()
    }
    pub fn finish_download(&mut self, version: &str, result: Result<Vec<u8>, String>) -> Result<(), String> {
        todo!()
    }
    pub fn begin_install(&mut self, products_installing: bool) -> Result<(P, Option<Vec<u8>>), String> {
        todo!()
    }
    pub fn install_failed(&mut self, offer: P, bytes: Option<Vec<u8>>, error: String) -> String {
        todo!()
    }
}
