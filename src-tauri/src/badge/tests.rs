use super::{dock_label, overlay_image, tray_icon};
use tauri::image::Image;

#[test]
fn no_pending_update_clears_the_dock_badge() {
    assert_eq!(dock_label(0), None);
}

#[test]
fn the_dock_badge_shows_the_pending_update_count() {
    assert_eq!(dock_label(1).as_deref(), Some("1"));
    assert_eq!(dock_label(10).as_deref(), Some("10"));
}

/// A size × size RGBA picture, as the webview draws it.
fn pixels(size: u32) -> Vec<u8> {
    vec![0xd1; (size * size * 4) as usize]
}

#[test]
fn no_pending_update_clears_the_taskbar_overlay() {
    assert!(matches!(overlay_image(0, Some(pixels(16)), 16), Ok(None)));
    assert!(matches!(overlay_image(0, None, 16), Ok(None)));
}

#[test]
fn a_pending_update_shows_the_drawn_picture_on_the_taskbar() {
    let image = overlay_image(3, Some(pixels(24)), 24).unwrap().expect("an overlay");
    assert_eq!((image.width(), image.height()), (24, 24));
    assert_eq!(image.rgba(), &pixels(24)[..]);
}

#[test]
fn refuses_a_pending_update_without_a_picture() {
    assert!(overlay_image(3, None, 16).is_err());
}

#[test]
fn refuses_a_picture_whose_bytes_do_not_match_its_size() {
    let mut short = pixels(16);
    short.pop();
    assert!(overlay_image(3, Some(short), 16).is_err());
    assert!(overlay_image(3, Some(pixels(16)), 24).is_err());
}

#[test]
fn refuses_an_empty_or_oversized_picture() {
    assert!(overlay_image(3, Some(Vec::new()), 0).is_err());
    assert!(overlay_image(3, Some(pixels(257)), 257).is_err());
    // A size whose byte count overflows u32 is refused, not wrapped.
    assert!(overlay_image(3, Some(Vec::new()), 1 << 15).is_err());
}

/// A size × size picture filled with one RGBA colour.
fn filled(size: u32, rgba: [u8; 4]) -> Image<'static> {
    Image::new_owned(rgba.repeat((size * size) as usize), size, size)
}

/// The RGBA colour of pixel (x, y).
fn pixel(image: &Image<'_>, x: u32, y: u32) -> [u8; 4] {
    let at = ((y * image.width() + x) * 4) as usize;
    image.rgba()[at..at + 4].try_into().unwrap()
}

const APP_ICON: [u8; 4] = [10, 20, 30, 255];
const DISC: [u8; 4] = [0xd1, 0x34, 0x38, 255];

#[test]
fn no_pending_update_keeps_the_plain_tray_icon() {
    let icon = tray_icon(&filled(32, APP_ICON), None);
    assert_eq!((icon.width(), icon.height()), (32, 32));
    assert_eq!(icon.rgba(), filled(32, APP_ICON).rgba());
}

#[test]
fn a_pending_update_draws_the_badge_on_the_tray_icons_bottom_right() {
    // The badge covers the bottom-right 5/8 of the icon (20 of 32 px), scaled
    // from the overlay whatever its size; the rest of the icon is untouched.
    let icon = tray_icon(&filled(32, APP_ICON), Some(&filled(16, DISC)));
    assert_eq!((icon.width(), icon.height()), (32, 32));
    assert_eq!(pixel(&icon, 12, 12), DISC);
    assert_eq!(pixel(&icon, 31, 31), DISC);
    assert_eq!(pixel(&icon, 11, 31), APP_ICON);
    assert_eq!(pixel(&icon, 31, 11), APP_ICON);
    assert_eq!(pixel(&icon, 0, 0), APP_ICON);
}

#[test]
fn the_transparent_corners_of_the_badge_let_the_tray_icon_show_through() {
    let icon = tray_icon(&filled(32, APP_ICON), Some(&filled(16, [0, 0, 0, 0])));
    assert_eq!(icon.rgba(), filled(32, APP_ICON).rgba());
    let half = tray_icon(&filled(32, [0, 0, 0, 255]), Some(&filled(16, [255, 255, 255, 128])));
    assert_eq!(pixel(&half, 31, 31), [128, 128, 128, 255]);
}
