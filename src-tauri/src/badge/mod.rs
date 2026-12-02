//! The pending-update count on the app icon (NOV-149): a number on the Dock
//! tile on macOS, and on Windows an overlay picture on the taskbar button,
//! which the webview draws (Windows has no text badge). The webview counts
//! the updates; this only checks and shows what it sends.

use tauri::image::Image;

#[cfg(test)]
mod tests;

/// The Dock badge text: the count, or none to clear the badge at zero
/// (`set_badge_count(Some(0))` would show "0").
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn dock_label(count: u32) -> Option<String> {
    (count > 0).then(|| count.to_string())
}

/// The taskbar overlay for `count`: none at zero, which clears it; otherwise
/// the `size` × `size` RGBA picture the webview drew, checked before use.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn overlay_image(count: u32, rgba: Option<Vec<u8>>, size: u32) -> Result<Option<Image<'static>>, String> {
    // Largest overlay accepted, in pixels a side. Windows draws the overlay at
    // 16 px at 100% scaling, so this leaves room for any display scale.
    const MAX_OVERLAY_SIZE: u32 = 256;
    if count == 0 {
        return Ok(None);
    }
    let rgba = rgba.ok_or("no badge picture for a pending update")?;
    if size == 0 || size > MAX_OVERLAY_SIZE {
        return Err(format!("badge picture must be 1 to {MAX_OVERLAY_SIZE} px a side, not {size}"));
    }
    let expected = (size * size * 4) as usize;
    if rgba.len() != expected {
        return Err(format!("badge picture has {} bytes, a {size} px RGBA picture has {expected}", rgba.len()));
    }
    Ok(Some(Image::new_owned(rgba, size, size)))
}
