//! The global hotkey, with its release: NSH's own `GlobalShortcut` reports
//! presses only, and holding to talk needs both.

use std::{
    collections::HashMap,
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use handy_keys::{Hotkey, HotkeyManager, HotkeyState};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

/// The named listeners.
static RUNNING: LazyLock<Mutex<HashMap<String, Listener>>> = LazyLock::new(Default::default);

/// Hears hotkeys, and keeps them from other apps, until it is dropped.
pub struct Listener(Arc<AtomicBool>);

impl Drop for Listener {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// Listens for `keystroke` in place of the hotkey `name` was before.
/// Receives `true` for a press and `false` for a release; ends when another
/// call replaces it. Fails where the app may not read the keyboard.
pub fn listen(name: &str, keystroke: &str) -> Result<UnboundedReceiver<bool>, String> {
    stop(name);
    let (send, receive) = unbounded_channel();
    let listener = hear(&[keystroke], move |pressed| send.send(pressed).is_ok())?;
    RUNNING.lock().unwrap().insert(name.to_owned(), listener);
    Ok(receive)
}

/// Calls `on_key` for each press and release of `keystrokes`, until it says
/// `false` or the listener is dropped.
pub fn hear(
    keystrokes: &[&str],
    mut on_key: impl FnMut(bool) -> bool + Send + 'static,
) -> Result<Listener, String> {
    // Keeps the keystroke from the focused app where the system lets us.
    let manager = HotkeyManager::new_with_blocking()
        .or_else(|_| HotkeyManager::new())
        .map_err(|e| e.to_string())?;
    for keystroke in keystrokes {
        let hotkey: Hotkey = keystroke.parse().map_err(|e| format!("{keystroke}: {e}"))?;
        manager.register(hotkey).map_err(|e| e.to_string())?;
    }

    let stopped = Arc::new(AtomicBool::new(false));
    let listener = Listener(stopped.clone());
    std::thread::Builder::new()
        .name("hotkey".into())
        .spawn(move || {
            while !stopped.load(Ordering::Relaxed) {
                // Polled, as `recv` could not be stopped; 10 ms is not felt.
                match manager.try_recv() {
                    Some(event) => {
                        if !on_key(event.state == HotkeyState::Pressed) {
                            return;
                        }
                    }
                    None => std::thread::sleep(Duration::from_millis(10)),
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(listener)
}

pub fn stop(name: &str) {
    RUNNING.lock().unwrap().remove(name);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_keystrokes_as_nsh_writes_them() {
        for keystroke in [
            "ctrl+shift+space",
            "ctrl+alt+d",
            "f9",
            "cmd+shift+1",
            "ctrl+`",
            "escape",
            "ctrl+shift+escape",
        ] {
            assert!(keystroke.parse::<Hotkey>().is_ok(), "{keystroke}");
        }
    }
}
