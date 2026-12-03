// Release builds on Windows get no console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod badge;
mod install;
mod launch;
mod selfupdate;

const PRODUCT_PAGE_BASE: &str = "https://novasuite.coding4pizza.com/";

/// Same rule as the catalog (NOV-002 "Injection safety"): the slug comes from
/// the webview, so it is checked again here before it reaches a URL.
fn is_safe_slug(slug: &str) -> bool {
    (1..=40).contains(&slug.len())
        && slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Builds the novasuite page of a product (novasuite routes `/$slug`).
fn product_page_url(slug: &str) -> Option<String> {
    is_safe_slug(slug).then(|| format!("{PRODUCT_PAGE_BASE}{slug}"))
}

/// Opens a product's novasuite page in the default browser. This is the
/// fallback while novasuite has no launch data (NOV-002 gaps G1/G2). The URL is
/// built here from a checked slug; nothing from the webview is run as a command.
#[tauri::command]
fn open_product_page(slug: String) -> Result<(), String> {
    let url = product_page_url(&slug).ok_or("refused: not a novasuite product slug")?;
    open_in_browser(&url).map_err(|error| format!("could not open {url}: {error}"))
}

/// The Nova Suite organisation on GitHub, which Home's "Star on GitHub" opens
/// (Stitch nova_suite_launcher_home code.html:30).
const GITHUB_PAGE: &str = "https://github.com/novapizza";

/// Opens [`GITHUB_PAGE`] in the default browser. The URL is fixed here; the
/// webview passes nothing.
#[tauri::command]
fn open_github() -> Result<(), String> {
    open_in_browser(GITHUB_PAGE).map_err(|error| format!("could not open {GITHUB_PAGE}: {error}"))
}

fn open_in_browser(url: &str) -> std::io::Result<()> {
    #[cfg(target_os = "windows")]
    let program = "explorer.exe";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let program = "xdg-open";
    // Argument list, no shell (NOV-002 "Injection safety").
    std::process::Command::new(program).arg(url).spawn().map(|_| ())
}

/// One installed program: (DisplayName, DisplayVersion, InstallLocation, bundle
/// id), as Windows lists it under the Uninstall registry keys. Windows has no
/// bundle id, so it is empty there. The UI matches these with novasuite's
/// launch ids (src/ui/installed.js). On macOS the four fields come from an
/// app's Info.plist (see `mac_app_entry`).
type Program = (String, String, String, String);

/// An Uninstall entry without a display name is not shown as a program by
/// Windows either (updates, components), so it is skipped.
fn program_entry(
    name: Option<String>,
    version: Option<String>,
    location: Option<String>,
) -> Option<Program> {
    let name = name.filter(|name| !name.trim().is_empty())?;
    Some((name, version.unwrap_or_default(), location.unwrap_or_default(), String::new()))
}

/// Per-user installs, machine-wide installs, and 32-bit machine-wide installs.
#[cfg(windows)]
fn read_installed_programs() -> Vec<Program> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;
    const UNINSTALL: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
    const UNINSTALL_32: &str = r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall";
    let roots = [
        (HKEY_CURRENT_USER, UNINSTALL),
        (HKEY_LOCAL_MACHINE, UNINSTALL),
        (HKEY_LOCAL_MACHINE, UNINSTALL_32),
    ];
    let mut programs = Vec::new();
    for (hive, path) in roots {
        let uninstall = match RegKey::predef(hive).open_subkey(path) {
            Ok(key) => key,
            // A missing key only means nothing was installed that way.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => {
                eprintln!("novalauncher: could not read {path}: {error}");
                continue;
            }
        };
        for name in uninstall.enum_keys() {
            let entry = match name.and_then(|name| uninstall.open_subkey(&name)) {
                Ok(entry) => entry,
                Err(error) => {
                    eprintln!("novalauncher: could not read an entry of {path}: {error}");
                    continue;
                }
            };
            // A value that is missing or not text is left empty.
            let text = |value: &str| entry.get_value::<String, _>(value).ok();
            programs.extend(program_entry(
                text("DisplayName"),
                text("DisplayVersion"),
                text("InstallLocation"),
            ));
        }
    }
    use install::System;
    match install::RealSystem.programs_dir() {
        Ok(folder) => programs.extend(find_portable_apps(&folder, std::path::Path::is_file, exe_product_version)),
        Err(error) => eprintln!("novalauncher: could not look for portable apps: {error}"),
    }
    programs
}

/// The portable Windows apps the install engine copied to `<programs>\<folder>`
/// (NOV-190). They have no Uninstall entry, so each one whose program is
/// there is listed as a [`Program`] named after its folder, with the version
/// of its program and the folder as its location. `is_file` and
/// `exe_version` reach the disk, so tests run on any OS.
#[cfg(any(windows, test))]
fn find_portable_apps(
    programs: &std::path::Path,
    is_file: impl Fn(&std::path::Path) -> bool,
    exe_version: impl Fn(&std::path::Path) -> Option<String>,
) -> Vec<Program> {
    install::PRODUCTS
        .iter()
        .filter_map(|product| {
            let portable = product.windows?.portable?;
            let exe = launch::portable_exe(product.slug, programs).filter(|exe| is_file(exe))?;
            let folder = exe.parent()?.to_string_lossy().into_owned();
            Some((portable.folder.to_string(), exe_version(&exe).unwrap_or_default(), folder, String::new()))
        })
        .collect()
}

/// A Windows version resource's numbers as text: `major.minor.patch`, and
/// `.build` only when it is not 0 (winresource writes `0.3.7` as `0.3.7.0`).
#[cfg(any(windows, test))]
fn file_version_text(most: u32, least: u32) -> String {
    let (major, minor, patch, build) = (most >> 16, most & 0xffff, least >> 16, least & 0xffff);
    if build == 0 {
        format!("{major}.{minor}.{patch}")
    } else {
        format!("{major}.{minor}.{patch}.{build}")
    }
}

/// The product version in a program's version resource, or none when it has
/// no readable one. NovaKey's is its Cargo.toml version (winresource), the
/// one its own updater compares with the release.
#[cfg(windows)]
fn exe_product_version(path: &std::path::Path) -> Option<String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FIXEDFILEINFO,
    };
    const FIXED_INFO_SIGNATURE: u32 = 0xFEEF_04BD;
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let root: [u16; 2] = [u16::from(b'\\'), 0];
    // SAFETY: every pointer passed is to a live, NUL-terminated or correctly
    // sized buffer owned here; the fixed info is copied out of `data` before
    // `data` is dropped, after its size and signature are checked.
    unsafe {
        let size = GetFileVersionInfoSizeW(wide.as_ptr(), std::ptr::null_mut());
        if size == 0 {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        if GetFileVersionInfoW(wide.as_ptr(), 0, size, data.as_mut_ptr().cast()) == 0 {
            return None;
        }
        let mut info: *mut std::ffi::c_void = std::ptr::null_mut();
        let mut len = 0u32;
        if VerQueryValueW(data.as_ptr().cast(), root.as_ptr(), &mut info, &mut len) == 0
            || info.is_null()
            || (len as usize) < std::mem::size_of::<VS_FIXEDFILEINFO>()
        {
            return None;
        }
        let fixed = std::ptr::read_unaligned(info.cast::<VS_FIXEDFILEINFO>());
        (fixed.dwSignature == FIXED_INFO_SIGNATURE)
            .then(|| file_version_text(fixed.dwProductVersionMS, fixed.dwProductVersionLS))
    }
}

/// The full paths of the running processes whose program file is named
/// `exe_name` (case ignored). A process whose path cannot be read (it ended
/// meanwhile, or runs as another user) is left out.
#[cfg(windows)]
fn running_exe_paths(exe_name: &str) -> Vec<std::path::PathBuf> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    let wanted = exe_name.to_lowercase();
    let mut paths = Vec::new();
    // SAFETY: the snapshot handle is checked and closed; the entry is a
    // zeroed PROCESSENTRY32W with its size set, as the API requires.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            eprintln!("novalauncher: could not list running programs: {}", std::io::Error::last_os_error());
            return paths;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        while more {
            let name = &entry.szExeFile;
            let name = String::from_utf16_lossy(&name[..name.iter().position(|&c| c == 0).unwrap_or(name.len())]);
            if name.to_lowercase() == wanted {
                paths.extend(process_image_path(entry.th32ProcessID));
            }
            more = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot);
    }
    paths
}

/// The full path of a running process's program, or none when it cannot be
/// opened for that query.
#[cfg(windows)]
fn process_image_path(process_id: u32) -> Option<std::path::PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    let mut buffer = vec![0u16; 32_768];
    let mut size = buffer.len() as u32;
    // SAFETY: the handle is checked and closed; the buffer holds `size` units.
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process_id);
        if process.is_null() {
            return None;
        }
        let read = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, buffer.as_mut_ptr(), &mut size) != 0;
        CloseHandle(process);
        read.then(|| std::ffi::OsString::from_wide(&buffer[..size as usize]).into())
    }
}

/// Windows paths name the same file whatever their letter case.
#[cfg(any(windows, test))]
fn same_windows_path(a: &std::path::Path, b: &std::path::Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

/// The running copies that are not the launcher's own install, each once.
#[cfg(any(windows, target_os = "macos", test))]
fn copies_elsewhere(
    running: Vec<std::path::PathBuf>,
    is_ours: impl Fn(&std::path::Path) -> bool,
) -> Vec<String> {
    let mut copies: Vec<String> = Vec::new();
    for path in running.into_iter().filter(|path| !is_ours(path)) {
        let path = path.to_string_lossy().into_owned();
        if !copies.contains(&path) {
            copies.push(path);
        }
    }
    copies
}

/// The copies of NovaKey still running from another folder than the one the
/// launcher installed it in (NOV-190). Other apps have no portable install.
#[cfg(windows)]
fn read_running_elsewhere(slug: &str) -> Result<Vec<String>, String> {
    use install::System;
    let programs = install::RealSystem.programs_dir()?;
    let Some(ours) = launch::portable_exe(slug, &programs) else {
        return Ok(Vec::new());
    };
    let name = ours.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(copies_elsewhere(running_exe_paths(&name), |path| same_windows_path(path, &ours)))
}

/// An Info.plist is a few KB; a larger file is not read (NOV-002 caps reads).
#[cfg(any(target_os = "macos", test))]
const MAX_INFO_PLIST_BYTES: usize = 1024 * 1024;

/// One installed macOS app as a [`Program`]: (CFBundleName,
/// CFBundleShortVersionString, path of the .app, CFBundleIdentifier), read
/// from its Info.plist. The UI matches the bundle id with novasuite's macOS
/// `bundleId`, and the bundle name with its Windows product name, as for a
/// Windows program (src/ui/installed.js). A missing bundle id is left empty.
#[cfg(any(target_os = "macos", test))]
fn mac_app_entry(info_plist: &[u8], app_path: &std::path::Path) -> Option<Program> {
    let app = app_path.display();
    if info_plist.len() > MAX_INFO_PLIST_BYTES {
        eprintln!("novalauncher: skipped {app}: its Info.plist is larger than {MAX_INFO_PLIST_BYTES} bytes");
        return None;
    }
    let info = match plist::Value::from_reader(std::io::Cursor::new(info_plist)) {
        Ok(info) => info,
        Err(error) => {
            eprintln!("novalauncher: skipped {app}: could not read its Info.plist: {error}");
            return None;
        }
    };
    let info = info.as_dictionary()?;
    let text = |key: &str| info.get(key).and_then(plist::Value::as_string).map(str::to_owned);
    let (name, version, location, _) = program_entry(
        text("CFBundleName"),
        text("CFBundleShortVersionString"),
        Some(app_path.to_string_lossy().into_owned()),
    )?;
    Some((name, version, location, text("CFBundleIdentifier").unwrap_or_default()))
}

/// The folders macOS apps are installed in: for all users, and for this user.
#[cfg(any(target_os = "macos", test))]
fn mac_app_folders(home: Option<&std::ffi::OsStr>) -> Vec<std::path::PathBuf> {
    let mut folders = vec![std::path::PathBuf::from("/Applications")];
    // HOME comes from the environment: a relative one would read from the
    // current folder, so only a rooted path is used.
    if let Some(home) = home.map(std::path::Path::new).filter(|home| home.has_root()) {
        folders.push(home.join("Applications"));
    }
    folders
}

/// Lists the .app bundles at the top of each folder and reads their
/// Info.plist. The file system is reached only through the two functions
/// passed in: list_folder gives the names in a folder, read_file a file's bytes.
#[cfg(any(target_os = "macos", test))]
fn find_mac_apps(
    folders: &[std::path::PathBuf],
    list_folder: impl Fn(&std::path::Path) -> std::io::Result<Vec<std::ffi::OsString>>,
    read_file: impl Fn(&std::path::Path) -> std::io::Result<Vec<u8>>,
) -> Vec<Program> {
    let mut apps = Vec::new();
    for folder in folders {
        let names = match list_folder(folder) {
            Ok(names) => names,
            // A missing folder only means nothing was installed there.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => {
                eprintln!("novalauncher: could not read {}: {error}", folder.display());
                continue;
            }
        };
        for name in names {
            let app = folder.join(name);
            if app.extension() != Some(std::ffi::OsStr::new("app")) {
                continue;
            }
            let info_plist = app.join("Contents").join("Info.plist");
            match read_file(&info_plist) {
                Ok(bytes) => apps.extend(mac_app_entry(&bytes, &app)),
                Err(error) => {
                    eprintln!("novalauncher: could not read {}: {error}", info_plist.display())
                }
            }
        }
    }
    apps
}

/// The .app bundles in /Applications and ~/Applications. Only reads folder
/// listings and Info.plist files; nothing is run.
#[cfg(target_os = "macos")]
fn read_installed_programs() -> Vec<Program> {
    let home = std::env::var_os("HOME");
    find_mac_apps(&mac_app_folders(home.as_deref()), folder_names, read_info_plist)
}

/// The names in a folder on disk. An entry that cannot be read is skipped.
#[cfg(any(target_os = "macos", test))]
fn folder_names(folder: &std::path::Path) -> std::io::Result<Vec<std::ffi::OsString>> {
    let mut names = Vec::new();
    for entry in std::fs::read_dir(folder)? {
        match entry {
            Ok(entry) => names.push(entry.file_name()),
            Err(error) => {
                eprintln!("novalauncher: could not read an entry of {}: {error}", folder.display())
            }
        }
    }
    Ok(names)
}

/// A file's bytes, read up to one byte past the Info.plist limit: enough for
/// mac_app_entry to refuse a larger file without reading all of it.
#[cfg(any(target_os = "macos", test))]
fn read_info_plist(path: &std::path::Path) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take(MAX_INFO_PLIST_BYTES as u64 + 1)
        .read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// The bundle id of a macOS app checked for copies running outside the
/// Applications folders after a first install: the apps published as Sparkle
/// appcasts (NovaKey, NovaClipboard), which people downloaded and ran by hand
/// before the launcher could install them (NOV-190). None for the others.
#[cfg(any(target_os = "macos", test))]
fn mac_bundle_checked_elsewhere(slug: &str) -> Option<&'static str> {
    let mac = install::PRODUCTS.iter().find(|product| product.slug == slug)?.mac?;
    mac.sparkle_key.map(|_| mac.bundle_id)
}

/// An app the install engine placed: at the top of one of the Applications
/// folders, where detection reads it.
#[cfg(any(target_os = "macos", test))]
fn in_app_folders(app: &std::path::Path, folders: &[std::path::PathBuf]) -> bool {
    app.parent().is_some_and(|parent| folders.iter().any(|folder| folder == parent))
}

/// The running copies of NovaKey or NovaClipboard whose .app is not at the
/// top of /Applications or ~/Applications. `ps` gives each process's
/// executable path; its .app's Info.plist must carry the product's bundle id.
#[cfg(target_os = "macos")]
fn read_running_elsewhere(slug: &str) -> Result<Vec<String>, String> {
    let Some(bundle_id) = mac_bundle_checked_elsewhere(slug) else {
        return Ok(Vec::new());
    };
    let output = std::process::Command::new("/bin/ps")
        .args(["-axo", "comm="])
        .output()
        .map_err(|error| format!("could not list running apps: {error}"))?;
    if !output.status.success() {
        return Err(format!("could not list running apps: ps exited with {}", output.status));
    }
    let is_product = |app: &std::path::Path| {
        read_info_plist(&app.join("Contents").join("Info.plist"))
            .ok()
            .and_then(|bytes| mac_app_entry(&bytes, app))
            .is_some_and(|(_, _, _, id)| id == bundle_id)
    };
    let apps = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| selfupdate::mac_bundle_of(std::path::Path::new(line.trim())))
        .filter(|app| app.has_root() && is_product(app))
        .collect();
    let folders = mac_app_folders(std::env::var_os("HOME").as_deref());
    Ok(copies_elsewhere(apps, |app| in_app_folders(app, &folders)))
}

/// Not built for other systems: nothing is installed there.
#[cfg(not(any(windows, target_os = "macos")))]
fn read_running_elsewhere(_slug: &str) -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

/// After a first install, the paths of copies of the app still running from
/// another folder than the launcher's (NOV-190): `invoke('running_elsewhere',
/// { productId })` resolves to a list of paths, empty for apps not checked,
/// and rejects for an unknown product. On a blocking thread, as it lists
/// processes.
#[tauri::command]
async fn running_elsewhere(product_id: String) -> Result<Vec<String>, String> {
    if !install::PRODUCTS.iter().any(|product| product.slug == product_id) {
        return Err(format!("unknown product {product_id:?}"));
    }
    tauri::async_runtime::spawn_blocking(move || read_running_elsewhere(&product_id))
        .await
        .map_err(|error| format!("looking for running copies stopped unexpectedly: {error}"))?
}

/// Detection covers Windows and macOS; elsewhere no program is reported.
#[cfg(not(any(windows, target_os = "macos")))]
fn read_installed_programs() -> Vec<Program> {
    Vec::new()
}

/// Lists installed programs for the UI, which asks after first paint. Async
/// and on a blocking thread, so reading the registry (or, on macOS, the app
/// folders) never holds up the window.
#[tauri::command]
async fn installed_programs() -> Result<Vec<Program>, String> {
    tauri::async_runtime::spawn_blocking(read_installed_programs)
        .await
        .map_err(|error| format!("could not list installed programs: {error}"))
}

/// Installs a Nova product from its release manifest (NOV-071). Contract, for
/// the UI: `invoke('install_product', { productId })` resolves when the app is
/// installed and rejects with a message; progress arrives as
/// `install-progress` events `{ productId, state, percent?, downloadedBytes?,
/// totalBytes?, bytesPerSecond?, message? }`.
/// Details in `install/mod.rs`. Async and on a blocking thread, so a download
/// never holds up the window or first paint.
#[tauri::command]
async fn install_product(app: tauri::AppHandle, product_id: String) -> Result<(), String> {
    use tauri::Emitter;
    let os = install::Os::current().ok_or("install is only supported on Windows and macOS")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut report = |progress: install::Progress| {
            if let Err(error) = app.emit(install::PROGRESS_EVENT, progress.payload(&product_id)) {
                eprintln!("novalauncher: could not send install progress: {error}");
            }
        };
        install::run_install(
            install::PRODUCTS,
            &product_id,
            os,
            install::Arch::current(),
            &install::RealSystem,
            &mut report,
        )
    })
    .await
    .map_err(|error| format!("install stopped unexpectedly: {error}"))?
    .map_err(|error| error.to_string())
}

/// Cancels a running install (NOV-103): `invoke('cancel_install', { productId })`.
/// The install ends with a `cancelled` event and its download is deleted.
/// Rejects when the product is not installing or its installer already runs.
#[tauri::command]
fn cancel_install(product_id: String) -> Result<(), String> {
    install::cancel(&product_id).map_err(|error| error.to_string())
}

/// Pauses a running install (NOV-103): `invoke('pause_install', { productId })`.
/// It holds at its next downloaded chunk and sends a `paused` event. Rejects
/// as `cancel_install` does.
#[tauri::command]
fn pause_install(product_id: String) -> Result<(), String> {
    install::pause(&product_id).map_err(|error| error.to_string())
}

/// Resumes a paused install (NOV-103): `invoke('resume_install', { productId })`.
#[tauri::command]
fn resume_install(product_id: String) -> Result<(), String> {
    install::resume(&product_id).map_err(|error| error.to_string())
}

/// Release notes of a product's latest release, for View Changelog (NOV-103):
/// `invoke('release_notes', { productId })` resolves to `{ version, notes,
/// changelog }` (each a string or null): version and notes read from the
/// release manifest the install uses, changelog the body of the GitHub
/// release the notes link to (NOV-109). On a blocking thread, as it fetches
/// the manifest and the release.
#[tauri::command]
async fn release_notes(product_id: String) -> Result<serde_json::Value, String> {
    let os = install::Os::current().ok_or("release notes are only read on Windows and macOS")?;
    tauri::async_runtime::spawn_blocking(move || {
        let notes = install::release_notes(install::PRODUCTS, &product_id, os, &install::RealSystem)?;
        Ok::<_, install::InstallError>(install::release_notes_payload(&notes, &install::RealSystem))
    })
    .await
    .map_err(|error| format!("reading release notes stopped unexpectedly: {error}"))?
    .map_err(|error| error.to_string())
}

/// The GitHub releases of a novapizza repo, for the News & Changelog page
/// (NOV-116): `invoke('github_releases', { repo })` resolves to `[{ tag,
/// publishedAt, body }]` and rejects with a message. Only plain repo names
/// are asked for (see `install::repo_releases`). On a blocking thread, as it
/// fetches from GitHub.
#[tauri::command]
async fn github_releases(repo: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || install::repo_releases(&repo, &install::RealSystem))
        .await
        .map_err(|error| format!("reading releases stopped unexpectedly: {error}"))?
}

/// Opens an installed Nova product (NOV-081). Contract, for the UI:
/// `invoke('launch_product', { productId })` resolves once the OS has been
/// asked to start the app and rejects with a message. Only slugs in
/// `launch::LAUNCH_IDS` are accepted. On a blocking thread, as macOS `open`
/// is waited for.
#[tauri::command]
async fn launch_product(product_id: String) -> Result<(), String> {
    let os = install::Os::current().ok_or("launch is only supported on Windows and macOS")?;
    tauri::async_runtime::spawn_blocking(move || launch::launch(&product_id, os))
        .await
        .map_err(|error| format!("launch stopped unexpectedly: {error}"))?
}

/// Marker read by scripts/measure-startup.mjs (READY_MARKER there).
const READY_MARKER: &str = "novalauncher:first-usable-window";

fn measuring() -> bool {
    std::env::var_os("NOVALAUNCHER_MEASURE").is_some()
}

/// Called by the UI once the first frame with the catalog is painted and its
/// controls work, and again after the window is shown by a second start.
/// Only with NOVALAUNCHER_MEASURE set: print the marker, then hide the window
/// as a user closing it would, so the next start is a warm open.
#[tauri::command]
fn first_paint(window: tauri::WebviewWindow) {
    if !measuring() {
        return;
    }
    use std::io::Write;
    let mut out = std::io::stdout();
    if let Err(error) = writeln!(out, "{READY_MARKER}").and_then(|()| out.flush()) {
        eprintln!("novalauncher: could not write the startup marker: {error}");
    }
    if let Err(error) = window.hide() {
        eprintln!("novalauncher: could not hide the window after measuring: {error}");
    }
}

/// Shows the pending-update count on the app icon (NOV-149):
/// `invoke('set_update_badge', { count, icon, size })`. On Windows `icon` is
/// the overlay the webview drew (`size` × `size` RGBA bytes, none at zero);
/// on macOS the Dock draws the count itself. A count of 0 clears the badge.
/// Rejects with a message when the picture is missing or the wrong size.
/// On Windows the tray icon gets the same badge, as a window hidden in the
/// tray has no taskbar button to show the overlay on.
#[tauri::command]
fn set_update_badge(window: tauri::WebviewWindow, count: u32, icon: Option<Vec<u8>>, size: u32) -> Result<(), String> {
    #[cfg(windows)]
    {
        use tauri::Manager;
        let overlay = badge::overlay_image(count, icon, size)?;
        let app = window.app_handle();
        if let (Some(tray), Some(app_icon)) = (app.tray_by_id(TRAY_ID), app.default_window_icon()) {
            tray.set_icon(Some(badge::tray_icon(app_icon, overlay.as_ref())))
                .map_err(|error| format!("could not set the tray badge: {error}"))?;
        }
        window
            .set_overlay_icon(overlay)
            .map_err(|error| format!("could not set the taskbar badge: {error}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        let _ = (icon, size); // The Dock draws the count itself.
        window
            .set_badge_label(badge::dock_label(count))
            .map_err(|error| format!("could not set the Dock badge: {error}"))?;
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = (window, count, icon, size); // Not built for other systems.
    Ok(())
}

const MAIN_WINDOW: &str = "main";
/// Id of the tray icon, to find it again for the update badge.
const TRAY_ID: &str = "main";

/// Shows the hidden (or minimised) window again and brings it to the front.
fn show_main_window(app: &tauri::AppHandle) {
    use tauri::Manager;
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        eprintln!("novalauncher: no main window to show");
        return;
    };
    let shown = window
        .show()
        .and_then(|()| window.unminimize())
        .and_then(|()| window.set_focus());
    if let Err(error) = shown {
        eprintln!("novalauncher: could not show the window: {error}");
        return;
    }
    if measuring() {
        // Report the first frame painted after the window is visible again.
        let signal = "requestAnimationFrame(() => requestAnimationFrame(() => window.__TAURI__.core.invoke('first_paint')))";
        if let Err(error) = window.eval(signal) {
            eprintln!("novalauncher: could not request the startup marker: {error}");
        }
    }
}

/// What a tray menu item does.
#[derive(Debug, PartialEq, Eq)]
enum TrayAction {
    Show,
    Quit,
}

/// Maps a tray menu item id to its action.
fn tray_action(id: &str) -> Option<TrayAction> {
    match id {
        "show" => Some(TrayAction::Show),
        "quit" => Some(TrayAction::Quit),
        _ => None,
    }
}

/// Tray icon: a left click shows the window; its menu shows it or quits.
/// Quitting from here is the only way to end the app, as closing only hides.
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let show = MenuItem::with_id(app, "show", "Show Nova Suite", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Nova Suite")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match tray_action(event.id.as_ref()) {
            Some(TrayAction::Show) => show_main_window(app),
            Some(TrayAction::Quit) => app.exit(0),
            None => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn main() {
    let mut context = tauri::generate_context!();
    // Launcher self-update (NOV-161): only a build given a feed at build time
    // gets the updater plugin, which refuses to start without its config.
    let feed = selfupdate::built_in_feed().unwrap_or_else(|error| {
        eprintln!("novalauncher: launcher updates are off: {error}");
        None
    });
    if let Some(feed) = &feed {
        context.config_mut().plugins.0.insert("updater".into(), selfupdate::plugin_config(feed));
    }
    let mut builder = tauri::Builder::default()
        // Registered first, as the plugin asks: a second start hands over to
        // the running app, which shows its window, then exits.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app)
        }));
    if feed.is_some() {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder
        .manage(selfupdate::SelfUpdate::new(feed.is_some()))
        .setup(|app| Ok(build_tray(app)?))
        // Closing hides the window; the app stays resident for a warm open.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if let Err(error) = window.hide() {
                    eprintln!("novalauncher: could not hide the window: {error}");
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_product_page,
            open_github,
            first_paint,
            set_update_badge,
            installed_programs,
            running_elsewhere,
            install_product,
            cancel_install,
            pause_install,
            resume_install,
            release_notes,
            github_releases,
            launch_product,
            selfupdate::launcher_update_state,
            selfupdate::check_launcher_update,
            selfupdate::download_launcher_update,
            selfupdate::install_launcher_update
        ])
        .run(context)
        .expect("novalauncher failed to start");
}

#[cfg(test)]
mod tests {
    use super::{
        copies_elsewhere, file_version_text, find_mac_apps, find_portable_apps, folder_names, in_app_folders,
        mac_app_entry, mac_app_folders, mac_bundle_checked_elsewhere, product_page_url, program_entry, read_info_plist,
        same_windows_path, tray_action, Program, TrayAction, MAX_INFO_PLIST_BYTES,
    };
    #[cfg(windows)]
    use super::{exe_product_version, running_exe_paths};
    use std::collections::HashMap;
    use std::ffi::{OsStr, OsString};
    use std::io;
    use std::path::{Path, PathBuf};

    /// An Info.plist in XML, as Xcode and electron-builder write it.
    fn xml_info_plist(entries: &str) -> Vec<u8> {
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>{entries}</dict></plist>"#
        )
        .into_bytes()
    }

    fn lossy(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn reads_name_version_path_and_bundle_id_of_a_mac_app() {
        let app = Path::new("/Applications").join("NovaPad.app");
        let plist = xml_info_plist(
            "<key>CFBundleIdentifier</key><string>com.novapad.app</string>\
             <key>CFBundleName</key><string>NovaPad</string>\
             <key>CFBundleShortVersionString</key><string>1.6.18</string>\
             <key>CFBundleVersion</key><string>1618</string>",
        );

        assert_eq!(
            mac_app_entry(&plist, &app),
            Some(("NovaPad".into(), "1.6.18".into(), lossy(&app), "com.novapad.app".into()))
        );
    }

    #[test]
    fn reads_a_binary_info_plist() {
        let mut info = plist::Dictionary::new();
        info.insert("CFBundleIdentifier".into(), "io.novapdf.app".into());
        info.insert("CFBundleName".into(), "NovaQuire".into());
        info.insert("CFBundleShortVersionString".into(), "0.3.0".into());
        let mut binary = Vec::new();
        plist::Value::Dictionary(info).to_writer_binary(&mut binary).unwrap();
        let app = Path::new("/Applications").join("NovaQuire.app");

        assert_eq!(
            mac_app_entry(&binary, &app),
            Some(("NovaQuire".into(), "0.3.0".into(), lossy(&app), "io.novapdf.app".into()))
        );
    }

    #[test]
    fn keeps_a_mac_app_without_a_version_or_bundle_id_as_empty_text() {
        let app = Path::new("/Applications").join("nmtr.app");
        for entries in [
            "<key>CFBundleName</key><string>nmtr</string>",
            "<key>CFBundleName</key><string>nmtr</string>\
             <key>CFBundleIdentifier</key><integer>7</integer>",
        ] {
            assert_eq!(
                mac_app_entry(&xml_info_plist(entries), &app),
                Some(("nmtr".into(), String::new(), lossy(&app), String::new())),
                "{entries}"
            );
        }
    }

    #[test]
    fn skips_a_mac_app_without_a_text_name() {
        let app = Path::new("/Applications").join("Odd.app");
        for entries in [
            "<key>CFBundleIdentifier</key><string>com.odd.app</string>",
            "<key>CFBundleName</key><integer>7</integer>",
            "<key>CFBundleName</key><string>  </string>",
        ] {
            assert_eq!(mac_app_entry(&xml_info_plist(entries), &app), None, "{entries}");
        }
    }

    #[test]
    fn skips_an_info_plist_that_is_not_a_dictionary_or_not_a_plist() {
        let app = Path::new("/Applications").join("Odd.app");
        let array = br#"<?xml version="1.0"?><plist version="1.0"><array/></plist>"#;
        for bytes in [&b""[..], b"not a plist", b"<plist><dict><key>", &array[..]] {
            assert_eq!(mac_app_entry(bytes, &app), None);
        }
    }

    #[test]
    fn skips_an_info_plist_larger_than_the_read_limit() {
        let app = Path::new("/Applications").join("Big.app");
        let padding = "<key>Pad</key><string>x</string>".repeat(MAX_INFO_PLIST_BYTES / 30);
        let plist = xml_info_plist(&format!(
            "<key>CFBundleName</key><string>Big</string>{padding}"
        ));
        assert!(plist.len() > MAX_INFO_PLIST_BYTES);

        assert_eq!(mac_app_entry(&plist, &app), None);
    }

    #[test]
    fn looks_in_the_shared_and_the_user_applications_folders() {
        assert_eq!(
            mac_app_folders(Some(OsStr::new("/Users/ana"))),
            vec![PathBuf::from("/Applications"), Path::new("/Users/ana").join("Applications")]
        );
    }

    #[test]
    fn looks_only_in_the_shared_folder_without_a_usable_home() {
        for home in [None, Some(OsStr::new("")), Some(OsStr::new("relative/home"))] {
            assert_eq!(mac_app_folders(home), vec![PathBuf::from("/Applications")], "{home:?}");
        }
    }

    /// A fake file system: folder listings and file contents by path.
    struct FakeDisk {
        folders: HashMap<PathBuf, io::Result<Vec<OsString>>>,
        files: HashMap<PathBuf, Vec<u8>>,
    }

    impl FakeDisk {
        fn new() -> Self {
            Self { folders: HashMap::new(), files: HashMap::new() }
        }

        fn folder(mut self, path: &Path, names: &[&str]) -> Self {
            self.folders.insert(path.into(), Ok(names.iter().map(OsString::from).collect()));
            self
        }

        fn unreadable_folder(mut self, path: &Path, kind: io::ErrorKind) -> Self {
            self.folders.insert(path.into(), Err(io::Error::from(kind)));
            self
        }

        fn app(mut self, app: &Path, name: &str, version: &str, bundle_id: &str) -> Self {
            let plist = xml_info_plist(&format!(
                "<key>CFBundleIdentifier</key><string>{bundle_id}</string>\
                 <key>CFBundleName</key><string>{name}</string>\
                 <key>CFBundleShortVersionString</key><string>{version}</string>"
            ));
            self.files.insert(app.join("Contents").join("Info.plist"), plist);
            self
        }

        fn find(&self, folders: &[PathBuf]) -> Vec<Program> {
            find_mac_apps(
                folders,
                |path| match self.folders.get(path) {
                    Some(Ok(names)) => Ok(names.clone()),
                    Some(Err(error)) => Err(io::Error::from(error.kind())),
                    None => Err(io::Error::from(io::ErrorKind::NotFound)),
                },
                |path| self.files.get(path).cloned().ok_or_else(|| io::Error::from(io::ErrorKind::NotFound)),
            )
        }
    }

    #[test]
    fn finds_the_apps_in_both_applications_folders() {
        let shared = PathBuf::from("/Applications");
        let user = Path::new("/Users/ana").join("Applications");
        let disk = FakeDisk::new()
            .folder(&shared, &["NovaFinder.app"])
            .folder(&user, &["NovaClipboard.app"])
            .app(&shared.join("NovaFinder.app"), "NovaFinder", "1.2.0", "com.novafinder.app")
            .app(&user.join("NovaClipboard.app"), "NovaClipboard", "2.0.1", "io.haunc.NovaClipboard");

        assert_eq!(
            disk.find(&[shared.clone(), user.clone()]),
            vec![
                (
                    "NovaFinder".into(),
                    "1.2.0".into(),
                    lossy(&shared.join("NovaFinder.app")),
                    "com.novafinder.app".into()
                ),
                (
                    "NovaClipboard".into(),
                    "2.0.1".into(),
                    lossy(&user.join("NovaClipboard.app")),
                    "io.haunc.NovaClipboard".into()
                ),
            ]
        );
    }

    fn nmtr_in(folder: &Path) -> Program {
        ("nmtr".into(), "1.0.6".into(), lossy(&folder.join("nmtr.app")), "com.nmtr.app".into())
    }

    #[test]
    fn reads_only_app_bundles_in_a_folder() {
        let shared = PathBuf::from("/Applications");
        let disk = FakeDisk::new()
            .folder(&shared, &[".DS_Store", "Utilities", "NovaPad.app.zip", "notes.txt", "nmtr.app"])
            .app(&shared.join("Utilities"), "Utilities", "1.0", "com.apple.utilities")
            .app(&shared.join("NovaPad.app.zip"), "NovaPad", "1.6.18", "com.novapad.app")
            .app(&shared.join("nmtr.app"), "nmtr", "1.0.6", "com.nmtr.app");

        assert_eq!(disk.find(&[shared.clone()]), vec![nmtr_in(&shared)]);
    }

    #[test]
    fn skips_a_missing_or_unreadable_folder_and_reads_the_others() {
        let missing = Path::new("/Users/ana").join("Applications");
        let denied = PathBuf::from("/Denied");
        let shared = PathBuf::from("/Applications");
        let disk = FakeDisk::new()
            .unreadable_folder(&denied, io::ErrorKind::PermissionDenied)
            .folder(&shared, &["nmtr.app"])
            .app(&shared.join("nmtr.app"), "nmtr", "1.0.6", "com.nmtr.app");

        assert_eq!(disk.find(&[missing, denied, shared.clone()]), vec![nmtr_in(&shared)]);
    }

    #[test]
    fn skips_an_app_whose_info_plist_is_missing_or_invalid() {
        let shared = PathBuf::from("/Applications");
        let mut disk = FakeDisk::new()
            .folder(&shared, &["Broken.app", "Empty.app", "nmtr.app"])
            .app(&shared.join("nmtr.app"), "nmtr", "1.0.6", "com.nmtr.app");
        disk.files.insert(shared.join("Broken.app").join("Contents").join("Info.plist"), b"<plist".to_vec());

        assert_eq!(disk.find(&[shared.clone()]), vec![nmtr_in(&shared)]);
    }

    /// A new, empty folder under the OS temp folder, removed when dropped.
    struct TempFolder(PathBuf);

    impl TempFolder {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!("novalauncher-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempFolder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn finds_an_app_bundle_on_a_real_disk() {
        let folder = TempFolder::new("disk-apps");
        let contents = folder.0.join("NovaPad.app").join("Contents");
        std::fs::create_dir_all(&contents).unwrap();
        std::fs::write(
            contents.join("Info.plist"),
            xml_info_plist(
                "<key>CFBundleIdentifier</key><string>com.novapad.app</string>\
                 <key>CFBundleName</key><string>NovaPad</string>\
                 <key>CFBundleShortVersionString</key><string>1.6.18</string>",
            ),
        )
        .unwrap();
        std::fs::write(folder.0.join("notes.txt"), "not an app").unwrap();
        let missing = folder.0.join("missing");

        assert_eq!(
            find_mac_apps(&[missing, folder.0.clone()], folder_names, read_info_plist),
            vec![(
                "NovaPad".into(),
                "1.6.18".into(),
                lossy(&folder.0.join("NovaPad.app")),
                "com.novapad.app".into()
            )]
        );
    }

    #[test]
    fn reads_no_more_of_a_file_than_one_byte_past_the_limit() {
        let folder = TempFolder::new("disk-big");
        let file = folder.0.join("Info.plist");
        std::fs::write(&file, vec![b'x'; MAX_INFO_PLIST_BYTES + 100]).unwrap();

        assert_eq!(read_info_plist(&file).unwrap().len(), MAX_INFO_PLIST_BYTES + 1);
    }

    /// The engine copies NovaKey's portable zip to `%LOCALAPPDATA%\Programs\
    /// NovaKey` and writes no Uninstall entry, so detection lists that folder
    /// itself, named after it, for the UI to match (NOV-190).
    #[test]
    fn finds_the_portable_app_the_launcher_installed() {
        let programs = Path::new(r"C:\Users\ana\AppData\Local\Programs");
        let exe = programs.join("NovaKey").join("NovaKey.exe");
        let found = find_portable_apps(programs, |path| path == exe, |path| (path == exe).then(|| "0.3.7".to_string()));

        assert_eq!(found, vec![("NovaKey".into(), "0.3.7".into(), lossy(&programs.join("NovaKey")), String::new())]);
    }

    #[test]
    fn finds_no_portable_app_whose_program_is_missing() {
        let programs = Path::new(r"C:\Users\ana\AppData\Local\Programs");

        assert_eq!(find_portable_apps(programs, |_| false, |_| Some("0.3.7".into())), vec![]);
    }

    #[test]
    fn keeps_a_portable_app_whose_program_has_no_version_as_empty_text() {
        let programs = Path::new(r"C:\Users\ana\AppData\Local\Programs");
        let found = find_portable_apps(programs, |_| true, |_| None);

        assert_eq!(found, vec![("NovaKey".into(), String::new(), lossy(&programs.join("NovaKey")), String::new())]);
    }

    #[test]
    fn looks_for_no_portable_app_under_a_relative_programs_folder() {
        assert_eq!(find_portable_apps(Path::new("Programs"), |_| true, |_| Some("0.3.7".into())), vec![]);
    }

    /// NovaKey's exe carries the version winresource copies from its
    /// Cargo.toml (0.3.7 as 0.3.7.0), which its own updater also compares.
    #[test]
    fn writes_a_windows_file_version_as_text() {
        assert_eq!(file_version_text(3, 7 << 16), "0.3.7");
        assert_eq!(file_version_text((1 << 16) | 10, (2 << 16) | 4), "1.10.2.4");
        assert_eq!(file_version_text(0, 0), "0.0.0");
    }

    #[cfg(windows)]
    #[test]
    fn reads_the_version_of_a_windows_program() {
        let system32 = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32");
        let version = exe_product_version(&system32.join("kernel32.dll")).expect("kernel32.dll has a version");
        assert!(version.split('.').all(|part| part.parse::<u32>().is_ok()), "{version}");
        assert!(version.split('.').count() >= 3, "{version}");
    }

    #[cfg(windows)]
    #[test]
    fn reads_no_version_of_a_file_without_one() {
        let folder = TempFolder::new("no-version");
        let file = folder.0.join("NovaKey.exe");
        std::fs::write(&file, b"not a program").unwrap();

        assert_eq!(exe_product_version(&file), None);
        assert_eq!(exe_product_version(&folder.0.join("missing.exe")), None);
    }

    /// The process lister must find a program by its file name, with its
    /// full path: this test's own process is one.
    #[cfg(windows)]
    #[test]
    fn lists_the_running_copies_of_a_windows_program_with_their_paths() {
        let me = std::env::current_exe().unwrap();
        let name = me.file_name().unwrap().to_str().unwrap().to_uppercase();
        let running = running_exe_paths(&name);

        assert!(running.iter().any(|path| same_windows_path(path, &me)), "{running:?} has {me:?}");
        assert!(running_exe_paths("no-such-program-nov190.exe").is_empty());
    }

    #[test]
    fn compares_windows_paths_ignoring_case() {
        let ours = Path::new(r"C:\Users\Ana\AppData\Local\Programs\NovaKey\NovaKey.exe");
        assert!(same_windows_path(Path::new(r"c:\users\ana\appdata\local\programs\novakey\NOVAKEY.EXE"), ours));
        assert!(!same_windows_path(Path::new(r"C:\Users\Ana\Downloads\NovaKey.exe"), ours));
    }

    #[test]
    fn keeps_only_the_running_copies_outside_the_launchers_folder_once_each() {
        let ours = PathBuf::from(r"C:\Programs\NovaKey\NovaKey.exe");
        let downloads = PathBuf::from(r"C:\Users\ana\Downloads\NovaKey.exe");
        let running = vec![ours.clone(), downloads.clone(), downloads.clone()];

        assert_eq!(copies_elsewhere(running, |path| path == ours), vec![lossy(&downloads)]);
        assert_eq!(copies_elsewhere(vec![ours.clone()], |path| path == ours), Vec::<String>::new());
    }

    #[test]
    fn counts_only_an_app_at_the_top_of_an_applications_folder_as_the_launchers() {
        let folders = vec![PathBuf::from("/Applications"), PathBuf::from("/Users/ana/Applications")];
        assert!(in_app_folders(Path::new("/Applications/NovaKey.app"), &folders));
        assert!(in_app_folders(Path::new("/Users/ana/Applications/NovaClipboard.app"), &folders));
        assert!(!in_app_folders(Path::new("/Users/ana/Downloads/NovaKey.app"), &folders));
        assert!(!in_app_folders(Path::new("/Applications/Old/NovaKey.app"), &folders));
    }

    /// Only the apps people downloaded by hand before the launcher installed
    /// them are checked: NovaKey (portable on Windows; appcast on macOS) and
    /// NovaClipboard (appcast on macOS). The other apps' installs are unchanged.
    #[test]
    fn checks_for_copies_elsewhere_only_for_novakey_and_novaclipboard() {
        assert_eq!(mac_bundle_checked_elsewhere("novakey"), Some("com.novakey.inputmethod"));
        assert_eq!(mac_bundle_checked_elsewhere("novaclipboard"), Some("io.haunc.NovaClipboard"));
        for slug in ["novapad", "lumia", "novafinder", "nope"] {
            assert_eq!(mac_bundle_checked_elsewhere(slug), None, "{slug}");
        }
    }

    #[test]
    fn keeps_an_installed_program_with_its_version_and_folder() {
        assert_eq!(
            program_entry(
                Some("NovaPad 1.6.18".into()),
                Some("1.6.18".into()),
                Some(r"C:\Apps\NovaPad".into())
            ),
            Some((
                "NovaPad 1.6.18".into(),
                "1.6.18".into(),
                r"C:\Apps\NovaPad".into(),
                String::new()
            ))
        );
    }

    #[test]
    fn keeps_a_program_without_version_or_folder_as_empty_text() {
        assert_eq!(
            program_entry(Some("nmtr".into()), None, None),
            Some(("nmtr".into(), String::new(), String::new(), String::new()))
        );
    }

    #[test]
    fn skips_an_uninstall_entry_without_a_display_name() {
        assert_eq!(program_entry(None, Some("1.0".into()), None), None);
        assert_eq!(program_entry(Some("  ".into()), None, None), None);
    }

    #[test]
    fn tray_show_item_shows_the_window() {
        assert_eq!(tray_action("show"), Some(TrayAction::Show));
    }

    #[test]
    fn tray_quit_item_quits_the_app() {
        assert_eq!(tray_action("quit"), Some(TrayAction::Quit));
    }

    #[test]
    fn unknown_tray_item_does_nothing() {
        assert_eq!(tray_action("Quit"), None);
        assert_eq!(tray_action(""), None);
    }

    #[test]
    fn builds_the_novasuite_page_for_a_safe_slug() {
        assert_eq!(
            product_page_url("novapad").as_deref(),
            Some("https://novasuite.coding4pizza.com/novapad")
        );
    }

    #[test]
    fn refuses_a_slug_that_could_change_the_url() {
        for slug in ["", "../admin", "novapad?x=1", "NovaPad", "a/b", &"a".repeat(41)] {
            assert_eq!(product_page_url(slug), None, "slug {slug:?}");
        }
    }
}
