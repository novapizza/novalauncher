use super::{dock_label, overlay_image};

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
