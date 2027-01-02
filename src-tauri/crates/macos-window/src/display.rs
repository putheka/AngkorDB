//! What the person asks of every app in System Settings: ▸ Accessibility ▸ Display (ANG-237), and
//! the accent color of ▸ Appearance (ANG-224).

/// Less motion, less see-through, more contrast, and the accent color.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DisplayOptions {
    pub reduce_motion: bool,
    pub reduce_transparency: bool,
    pub increase_contrast: bool,
    /// Red, green and blue; `None` when the system has no such color to give.
    pub accent: Option<[u8; 3]>,
}

#[cfg(target_os = "macos")]
pub fn display_options() -> DisplayOptions {
    let workspace = objc2_app_kit::NSWorkspace::sharedWorkspace();
    DisplayOptions {
        reduce_motion: workspace.accessibilityDisplayShouldReduceMotion(),
        reduce_transparency: workspace.accessibilityDisplayShouldReduceTransparency(),
        increase_contrast: workspace.accessibilityDisplayShouldIncreaseContrast(),
        accent: accent(),
    }
}

/// The accent color as plain sRGB. It is a "catalog" color: it has parts only once converted.
#[cfg(target_os = "macos")]
fn accent() -> Option<[u8; 3]> {
    use objc2_app_kit::{NSColor, NSColorSpace};

    let color =
        NSColor::controlAccentColor().colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())?;
    let byte = |part: f64| (part.clamp(0.0, 1.0) * 255.0).round() as u8;
    Some([
        byte(color.redComponent()),
        byte(color.greenComponent()),
        byte(color.blueComponent()),
    ])
}

/// Less motion, less see-through and more contrast are told to the page by the web view itself.
#[cfg(windows)]
pub fn display_options() -> DisplayOptions {
    DisplayOptions {
        accent: windows_registry::CURRENT_USER
            .open(r"Software\Microsoft\Windows\DWM")
            .and_then(|key| key.get_u32("AccentColor"))
            .ok()
            .map(from_abgr),
        ..DisplayOptions::default()
    }
}

/// Windows writes a color as `0xAABBGGRR`.
#[cfg_attr(not(windows), allow(dead_code))]
fn from_abgr(color: u32) -> [u8; 3] {
    let [red, green, blue, _] = color.to_le_bytes();
    [red, green, blue]
}

#[test]
fn a_color_of_windows_is_read_from_its_end() {
    // The blue that Windows 11 starts with, #0078D4.
    assert_eq!(from_abgr(0xffd4_7800), [0x00, 0x78, 0xd4]);
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn display_options() -> DisplayOptions {
    DisplayOptions::default()
}

/// Call `handler` whenever one of them changes, for as long as the app runs.
#[cfg(target_os = "macos")]
pub fn on_display_options_change(handler: impl Fn(DisplayOptions) + 'static) {
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2_app_kit::{
        NSSystemColorsDidChangeNotification, NSWorkspace,
        NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification,
    };
    use objc2_foundation::{NSNotification, NSNotificationCenter};

    let block = RcBlock::new(move |_: NonNull<NSNotification>| handler(display_options()));
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    // SAFETY: the notifications' names are constants of AppKit. macOS posts them on the main thread,
    // where the app sets this up, and with no queue the block runs right there. The center keeps
    // the block and the observer until it is removed, which never happens.
    unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification),
            None,
            None,
            &block,
        );
        // Another accent color is told in the app's own center.
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(NSSystemColorsDidChangeNotification),
            None,
            None,
            &block,
        );
    }
}

/// Elsewhere nothing tells it; the app asks again when one of its windows comes forward.
#[cfg(not(target_os = "macos"))]
pub fn on_display_options_change(_handler: impl Fn(DisplayOptions) + 'static) {}
