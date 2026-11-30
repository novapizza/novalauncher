//! Launches an installed Nova product (NOV-081) with novasuite's launch ids.
//!
//! - **Windows:** `explorer.exe shell:AppsFolder\<appId>`. novasuite's
//!   `launch.windows.appId` is the app's AppUserModelID, which its installer
//!   gives the Start menu shortcut, so Windows opens the app whatever folder it
//!   was installed in. A product with no app id cannot be launched.
//! - **macOS:** `open -b <bundleId>`: Launch Services opens the app with that
//!   bundle id wherever it is.
//!
//! The webview only names a slug; the ids are compiled in ([`LAUNCH_IDS`]).

use crate::install::Os;

#[cfg(test)]
mod tests;

/// novasuite's launch ids of one product (`launch` in `products.ts`).
pub struct LaunchIds {
    pub slug: &'static str,
    /// `launch.windows.appId`: the AppUserModelID of the app's Start menu entry.
    pub windows_app_id: Option<&'static str>,
    /// `launch.mac.bundleId`: the app's CFBundleIdentifier. Every product
    /// with launch ids has one.
    pub mac_bundle_id: &'static str,
}

const fn ids(slug: &'static str, windows_app_id: Option<&'static str>, mac_bundle_id: &'static str) -> LaunchIds {
    LaunchIds { slug, windows_app_id, mac_bundle_id }
}

/// Compiled in, as for the install engine, so the webview only names a slug.
/// The ids are novasuite's, as in the snapshot `src/ui/catalog.data.js` (a
/// test keeps them in step). Nova Cirrus has none, so it cannot be launched.
pub const LAUNCH_IDS: &[LaunchIds] = &[
    ids("novapad", Some("com.novapad.app"), "com.novapad.app"),
    ids("lumia", Some("com.lumia.app"), "com.lumia.app"),
    ids("novafinder", None, "com.novafinder.app"),
    ids("novagitx", Some("com.novagitx.app"), "com.novagitx.app"),
    ids("novaclipboard", None, "io.haunc.NovaClipboard"),
    ids("novakey", None, "com.novakey.inputmethod"),
    ids("nmtr", Some("com.nmtr.app"), "com.nmtr.app"),
    ids("novaproxy", Some("dev.novaproxy.app"), "dev.novaproxy.app"),
    ids("novapdf", Some("io.novapdf.app"), "io.novapdf.app"),
];

/// The program to start and its arguments, for one product on one OS.
pub fn launch_command(slug: &str, os: Os) -> Result<(&'static str, Vec<String>), String> {
    let ids = LAUNCH_IDS
        .iter()
        .find(|ids| ids.slug == slug)
        .ok_or_else(|| format!("unknown product {slug:?}"))?;
    match os {
        Os::Windows => {
            let app_id = ids
                .windows_app_id
                .ok_or_else(|| format!("cannot launch {slug}: novasuite has no Windows app id for it"))?;
            Ok(("explorer.exe", vec![format!(r"shell:AppsFolder\{app_id}")]))
        }
        Os::Mac => Ok(("open", vec!["-b".to_string(), ids.mac_bundle_id.to_string()])),
    }
}

/// Asks the OS to start the product's app. Argument list, no shell (NOV-002
/// "Injection safety"); program and arguments come from [`launch_command`].
pub fn launch(slug: &str, os: Os) -> Result<(), String> {
    let (program, args) = launch_command(slug, os)?;
    let mut command = std::process::Command::new(program);
    command.args(&args);
    let not_started = |error: std::io::Error| format!("could not start {program}: {error}");
    match os {
        // explorer.exe's exit code does not say whether the app opened (it is
        // 1 on success too), so only a failed start is reported. An unknown
        // app id makes Explorer show its own error.
        Os::Windows => command.spawn().map(|_| ()).map_err(not_started),
        Os::Mac => {
            let output = command.output().map_err(not_started)?;
            open_outcome(output.status.success(), &output.stderr)
        }
    }
}

/// How macOS `open` ended: it exits non-zero, with the reason on stderr, when
/// no app has the bundle id or the app cannot start.
pub fn open_outcome(success: bool, stderr: &[u8]) -> Result<(), String> {
    if success {
        return Ok(());
    }
    let message = String::from_utf8_lossy(stderr);
    let message = message.trim();
    Err(format!(
        "could not launch: {}",
        if message.is_empty() { "open failed without a message" } else { message }
    ))
}
