//! Screen lock and sleep lock the vault (apps/desktop/CLAUDE.md, Window, tray and lock).

use std::{ptr::NonNull, rc::Rc};

use block2::RcBlock;
use objc2_app_kit::{NSWorkspace, NSWorkspaceWillSleepNotification};
use objc2_foundation::{NSDistributedNotificationCenter, NSNotification, NSString};

/// Posted by loginwindow when the screen locks; no SDK constant names it.
pub const SCREEN_LOCKED: &str = "com.apple.screenIsLocked";

/// Call on the main thread: both notifications arrive on its run loop.
pub fn on_screen_lock_or_sleep(lock: impl Fn() + 'static) {
    let lock = Rc::new(lock);
    let on_screen_lock = {
        let lock = Rc::clone(&lock);
        RcBlock::new(move |_: NonNull<NSNotification>| lock())
    };
    let on_sleep = RcBlock::new(move |_: NonNull<NSNotification>| lock());
    let screen_locked = NSString::from_str(SCREEN_LOCKED);
    // SAFETY: the blocks are 'static and take only the notification, as the API expects.
    let observers = unsafe {
        [
            NSDistributedNotificationCenter::defaultCenter()
                .addObserverForName_object_queue_usingBlock(
                    Some(&screen_locked),
                    None,
                    None,
                    &on_screen_lock,
                ),
            NSWorkspace::sharedWorkspace()
                .notificationCenter()
                .addObserverForName_object_queue_usingBlock(
                    Some(NSWorkspaceWillSleepNotification),
                    None,
                    None,
                    &on_sleep,
                ),
        ]
    };
    // Observed for the app's whole life: never removed.
    std::mem::forget(observers);
}
