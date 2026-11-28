// Release builds on Windows get no console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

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

/// Marker read by scripts/measure-startup.mjs (READY_MARKER there).
const READY_MARKER: &str = "novalauncher:first-usable-window";

/// Called by the UI once the first frame with the catalog is painted and its
/// controls work. Only with NOVALAUNCHER_MEASURE set: print the marker and quit.
#[tauri::command]
fn first_paint(app: tauri::AppHandle) {
    if std::env::var_os("NOVALAUNCHER_MEASURE").is_none() {
        return;
    }
    use std::io::Write;
    let mut out = std::io::stdout();
    if let Err(error) = writeln!(out, "{READY_MARKER}").and_then(|()| out.flush()) {
        eprintln!("novalauncher: could not write the startup marker: {error}");
    }
    app.exit(0);
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![open_product_page, first_paint])
        .run(tauri::generate_context!())
        .expect("novalauncher failed to start");
}

/// What a tray menu item does.
#[derive(Debug, PartialEq, Eq)]
enum TrayAction {
    Show,
    Quit,
}

/// Maps a tray menu item id to its action.
fn tray_action(_id: &str) -> Option<TrayAction> {
    None
}

#[cfg(test)]
mod tests {
    use super::{product_page_url, tray_action, TrayAction};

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
