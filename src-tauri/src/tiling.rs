//! App-local fallback for Fn-Control-arrow events that reach the editor.
//! System-handled shortcuts never need a global event tap or Accessibility.
use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2_app_kit::{
    NSEvent, NSEventMask, NSEventModifierFlags as Flags, NSEventType, NSWindow, NSWindowStyleMask,
};
use std::{cell::Cell, ptr::NonNull};

#[derive(Clone, Copy, Debug, PartialEq)]
enum Side {
    Left,
    Right,
    Bottom,
    Top,
}

fn shortcut(key: u16, flags: Flags, physical_fn: bool) -> Option<Side> {
    // AppKit also sets Function on plain arrows. Require the actual Fn key
    // so Control-arrow continues to work in Mission Control and Monaco.
    if !physical_fn
        || !flags.contains(Flags::Control)
        || flags.intersects(Flags::Shift | Flags::Option | Flags::Command)
    {
        return None;
    }
    match key {
        123 | 115 => Some(Side::Left), // Fn-Left may be delivered as Home
        124 | 119 => Some(Side::Right),
        125 | 121 => Some(Side::Bottom),
        126 | 116 => Some(Side::Top),
        _ => None,
    }
}

pub fn apply(window: &NSWindow, key: u16, flags: Flags, physical_fn: bool) -> bool {
    let Some(side) = shortcut(key, flags, physical_fn) else {
        return false;
    };
    if window.styleMask().contains(NSWindowStyleMask::FullScreen) || window.isMiniaturized() {
        return false;
    }
    let Some(screen) = window.screen() else {
        return false;
    };
    let mut rect = screen.visibleFrame();
    match side {
        Side::Left | Side::Right => {
            let half = (rect.size.width / 2.).floor();
            if side == Side::Right {
                rect.origin.x += half;
                rect.size.width -= half;
            } else {
                rect.size.width = half;
            }
        }
        Side::Top | Side::Bottom => {
            let half = (rect.size.height / 2.).floor();
            if side == Side::Top {
                rect.origin.y += half;
                rect.size.height -= half;
            } else {
                rect.size.height = half;
            }
        }
    }
    let min = window.minSize();
    if rect.size.width < min.width || rect.size.height < min.height {
        return false;
    }
    window.setFrame_display(rect, true);
    true
}

pub fn install(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    let handle = window.ns_window()? as usize;
    let held = Cell::new(false);
    let handler = RcBlock::new(move |ptr: NonNull<NSEvent>| -> *mut NSEvent {
        let Some(mtm) = MainThreadMarker::new() else {
            return ptr.as_ptr();
        };
        // AppKit supplies a live event to this synchronous local monitor.
        let event = unsafe { ptr.as_ref() };
        let flags = event.modifierFlags();
        if event.r#type() == NSEventType::FlagsChanged {
            if event.keyCode() == 63 || !flags.contains(Flags::Function) {
                held.set(flags.contains(Flags::Function));
            }
        } else if let Some(win) = event.window(mtm) {
            if std::ptr::eq(&*win, handle as *const NSWindow)
                && win.isKeyWindow()
                && apply(
                    &win,
                    event.keyCode(),
                    flags,
                    held.get() || NSEvent::modifierFlags_class().contains(Flags::Function),
                )
            {
                return std::ptr::null_mut();
            }
        }
        ptr.as_ptr()
    });
    // One main window for the lifetime of the process. AppKit copies the
    // block. It returns only its original event or null when consumed.
    let monitor = unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(
            NSEventMask::KeyDown | NSEventMask::FlagsChanged,
            &handler,
        )
    };
    if monitor.is_none() {
        eprintln!("AppKit did not install the local tiling fallback");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_arrows_and_fn_navigation() {
        for (index, side) in [Side::Left, Side::Right, Side::Bottom, Side::Top]
            .into_iter()
            .enumerate()
        {
            let keys = [123 + index as u16, [115, 119, 121, 116][index]];
            for key in keys {
                let flags = Flags::Function | Flags::Control;
                assert_eq!(shortcut(key, flags, true), Some(side));
                assert_eq!(shortcut(key, flags, false), None);
                assert_eq!(shortcut(key, Flags::Function, true), None);
                for extra in [Flags::Shift, Flags::Option, Flags::Command] {
                    assert_eq!(shortcut(key, flags | extra, true), None);
                }
            }
        }
    }
}
