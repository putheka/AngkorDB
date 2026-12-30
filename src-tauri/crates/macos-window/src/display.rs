//! What the person asks of every app in System Settings ▸ Accessibility ▸ Display (ANG-237).

/// Less motion, less see-through, more contrast.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DisplayOptions {
    pub reduce_motion: bool,
    pub reduce_transparency: bool,
    pub increase_contrast: bool,
}

#[cfg(target_os = "macos")]
pub fn display_options() -> DisplayOptions {
    let workspace = objc2_app_kit::NSWorkspace::sharedWorkspace();
    DisplayOptions {
        reduce_motion: workspace.accessibilityDisplayShouldReduceMotion(),
        reduce_transparency: workspace.accessibilityDisplayShouldReduceTransparency(),
        increase_contrast: workspace.accessibilityDisplayShouldIncreaseContrast(),
    }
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
    use objc2_app_kit::{NSWorkspace, NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification};
    use objc2_foundation::NSNotification;

    let block = RcBlock::new(move |_: NonNull<NSNotification>| handler(display_options()));
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    // SAFETY: the notification's name is a constant of AppKit. macOS posts it on the main thread,
    // where the app sets this up, and with no queue the block runs right there. The center keeps
    // the block and the observer until it is removed, which never happens.
    unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification),
            None,
            None,
            &block,
        );
    }
}

#[cfg(not(target_os = "macos"))]
pub fn on_display_options_change(_handler: impl Fn(DisplayOptions) + 'static) {}
