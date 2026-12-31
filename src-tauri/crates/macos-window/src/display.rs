//! What the person asks of every app in System Settings: ▸ Accessibility ▸ Display (ANG-237), and
//! the accent color of ▸ Appearance (ANG-224).

/// Less motion, less see-through, more contrast, and the accent color.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DisplayOptions {
    pub reduce_motion: bool,
    pub reduce_transparency: bool,
    pub increase_contrast: bool,
    /// Red, green and blue; `None` when macOS has no such color to give.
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

#[cfg(not(target_os = "macos"))]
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

#[cfg(not(target_os = "macos"))]
pub fn on_display_options_change(_handler: impl Fn(DisplayOptions) + 'static) {}
