//! The global hotkey, with its release: NSH's own `GlobalShortcut` reports
//! presses only, and holding to talk needs both.

use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use handy_keys::{Hotkey, HotkeyManager, HotkeyState};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

/// The running listener's stop flag.
static RUNNING: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

/// Listens for `keystroke` in place of the hotkey listened for before.
/// Receives `true` for a press and `false` for a release; ends when another
/// call replaces it. Fails where the app may not read the keyboard.
pub fn listen(keystroke: &str) -> Result<UnboundedReceiver<bool>, String> {
    let hotkey: Hotkey = keystroke.parse().map_err(|e| format!("{keystroke}: {e}"))?;
    stop();
    // Keeps the keystroke from the focused app where the system lets us.
    let manager = HotkeyManager::new_with_blocking()
        .or_else(|_| HotkeyManager::new())
        .map_err(|e| e.to_string())?;
    manager.register(hotkey).map_err(|e| e.to_string())?;

    let stopped = Arc::new(AtomicBool::new(false));
    *RUNNING.lock().unwrap() = Some(stopped.clone());
    let (send, receive) = unbounded_channel();
    std::thread::Builder::new()
        .name("hotkey".into())
        .spawn(move || {
            while !stopped.load(Ordering::Relaxed) {
                // Polled, as `recv` could not be stopped; 10 ms is not felt.
                match manager.try_recv() {
                    Some(event) => {
                        if send.send(event.state == HotkeyState::Pressed).is_err() {
                            return;
                        }
                    }
                    None => std::thread::sleep(Duration::from_millis(10)),
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(receive)
}

pub fn stop() {
    if let Some(stopped) = RUNNING.lock().unwrap().take() {
        stopped.store(true, Ordering::Relaxed);
    }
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
        ] {
            assert!(keystroke.parse::<Hotkey>().is_ok(), "{keystroke}");
        }
    }
}
