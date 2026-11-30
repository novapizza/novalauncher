// Release builds on Windows get no console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod install;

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

/// One installed program: (DisplayName, DisplayVersion, InstallLocation), as
/// Windows lists it under the Uninstall registry keys. The UI matches these
/// with novasuite's launch ids (src/ui/installed.js).
type Program = (String, String, String);

/// An Uninstall entry without a display name is not shown as a program by
/// Windows either (updates, components), so it is skipped.
fn program_entry(
    name: Option<String>,
    version: Option<String>,
    location: Option<String>,
) -> Option<Program> {
    let name = name.filter(|name| !name.trim().is_empty())?;
    Some((name, version.unwrap_or_default(), location.unwrap_or_default()))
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
    programs
}

/// Detection covers Windows only for now; elsewhere no program is reported.
#[cfg(not(windows))]
fn read_installed_programs() -> Vec<Program> {
    Vec::new()
}

/// Lists installed programs for the UI, which asks after first paint. Async
/// and on a blocking thread, so reading the registry never holds up the window.
#[tauri::command]
async fn installed_programs() -> Result<Vec<Program>, String> {
    tauri::async_runtime::spawn_blocking(read_installed_programs)
        .await
        .map_err(|error| format!("could not list installed programs: {error}"))
}

/// Installs a Nova product from its release manifest (NOV-071). Contract, for
/// the UI: `invoke('install_product', { productId })` resolves when the app is
/// installed and rejects with a message; progress arrives as
/// `install-progress` events `{ productId, state, percent?, message? }`.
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

const MAIN_WINDOW: &str = "main";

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
    let mut tray = TrayIconBuilder::new()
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
    tauri::Builder::default()
        // Registered first, as the plugin asks: a second start hands over to
        // the running app, which shows its window, then exits.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app)
        }))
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
            first_paint,
            installed_programs,
            install_product
        ])
        .run(tauri::generate_context!())
        .expect("novalauncher failed to start");
}

#[cfg(test)]
mod tests {
    use super::{product_page_url, program_entry, tray_action, TrayAction};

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
                r"C:\Apps\NovaPad".into()
            ))
        );
    }

    #[test]
    fn keeps_a_program_without_version_or_folder_as_empty_text() {
        assert_eq!(
            program_entry(Some("nmtr".into()), None, None),
            Some(("nmtr".into(), String::new(), String::new()))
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
