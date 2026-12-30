//! Putting text into the app the user is in: through the clipboard and that
//! app's own paste shortcut, which every kind of text field understands.

use std::{
    process::{Command, Stdio},
    sync::Mutex,
    time::Duration,
};

use arboard::Clipboard;
use enigo::{Direction, Enigo, Key, Keyboard, NewConError, Settings};

use crate::copied::Copied;

/// Kept open: on X11 and Wayland the clipboard's text is served by the app
/// that set it. Also keeps two pastes from interleaving.
static CLIPBOARD: Mutex<Option<Clipboard>> = Mutex::new(None);

/// How long apps get to read the clipboard before it is restored.
const SETTLE: Duration = Duration::from_millis(400);

pub fn copy(text: &str) -> Result<(), String> {
    with_clipboard(|c| c.set_text(text).map_err(text_error))
}

/// Pastes `text` and puts back what was on the clipboard. On an
/// error, `text` is left on the clipboard for the user to paste.
pub fn paste(text: &str, with_shift: bool) -> Result<(), String> {
    with_clipboard(|clipboard| {
        let before = Copied::read(clipboard);
        clipboard.set_text(text).map_err(text_error)?;
        // The clipboard managers of the desktop see it first.
        std::thread::sleep(Duration::from_millis(60));
        press_paste(with_shift)?;
        std::thread::sleep(SETTLE);
        before.restore(clipboard)
    })
}

fn with_clipboard<R>(f: impl FnOnce(&mut Clipboard) -> Result<R, String>) -> Result<R, String> {
    let mut slot = CLIPBOARD.lock().unwrap_or_else(|e| e.into_inner());
    if slot.is_none() {
        *slot = Some(Clipboard::new().map_err(text_error)?);
    }
    f(slot.as_mut().expect("opened above"))
}

pub fn text_error(error: arboard::Error) -> String {
    format!("The clipboard could not be used: {error}")
}

/// Whether the system lets the app press keys: macOS asks the user first,
/// here when `ask` is set.
pub fn allowed(ask: bool) -> bool {
    let settings = Settings {
        open_prompt_to_get_permissions: ask,
        ..Settings::default()
    };
    !cfg!(target_os = "macos") || Enigo::new(&settings).is_ok()
}

/// The V key. macOS gets its place on the keyboard: finding the key by letter
/// asks the keyboard layout, which only the main thread may.
/// shortcut: on Dvorak that place is another letter, find the key on the main
/// thread when someone needs it.
#[cfg(target_os = "macos")]
const V: Key = Key::Other(9);
/// The same in every layout: by letter, a Cyrillic one has none.
#[cfg(windows)]
const V: Key = Key::V;
#[cfg(target_os = "linux")]
const V: Key = Key::Unicode('v');

fn press_paste(with_shift: bool) -> Result<(), String> {
    if std::env::var_os("WAYLAND_DISPLAY").is_some() && helper(with_shift) {
        return Ok(());
    }
    let failed = |e: &dyn std::fmt::Display| format!("The paste shortcut could not be sent: {e}");
    let mut keys = Enigo::new(&Settings::default()).map_err(|e| match e {
        NewConError::NoPermission => {
            "To paste for you, TinyScribe must be allowed in System Settings, Privacy & Security, Accessibility.".into()
        }
        e => failed(&e),
    })?;
    // The dictation shortcut may still be held: Ctrl+Alt+V is no paste.
    for key in [Key::Shift, Key::Alt, Key::Meta, Key::Control] {
        keys.key(key, Direction::Release).map_err(|e| failed(&e))?;
    }
    let modifiers = if cfg!(target_os = "macos") {
        &[Key::Meta][..]
    } else if with_shift {
        &[Key::Control, Key::Shift][..]
    } else {
        &[Key::Control]
    };
    let mut result = Ok(());
    for key in modifiers {
        result = result.and_then(|()| keys.key(*key, Direction::Press));
    }
    result = result.and_then(|()| keys.key(V, Direction::Click));
    // Released even after an error, or the user's next key is a shortcut.
    for key in modifiers.iter().rev() {
        result = keys.key(*key, Direction::Release).and(result);
    }
    result.map_err(|e| failed(&e))
}

/// Wayland compositors differ in who may send keys; these tools cover them
/// where they are installed (wtype: Sway, Hyprland, KDE; ydotool: any).
fn helper(with_shift: bool) -> bool {
    let run = |program: &str, args: &[&str]| {
        Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    };
    if with_shift {
        run(
            "wtype",
            &[
                "-M", "ctrl", "-M", "shift", "v", "-m", "shift", "-m", "ctrl",
            ],
        ) || run(
            "ydotool",
            &["key", "29:1", "42:1", "47:1", "47:0", "42:0", "29:0"],
        )
    } else {
        run("wtype", &["-M", "ctrl", "v", "-m", "ctrl"])
            || run("ydotool", &["key", "29:1", "47:1", "47:0", "29:0"])
    }
}
