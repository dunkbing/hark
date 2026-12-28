// The global shortcut. Pressed, it starts or stops a recording; held, it
// records until released.
import { computed, effect, signal } from "nsh";
import { GlobalShortcut } from "nsh/desktop";
import { Hotkey } from "dictation";
import { busy, stop, toggle } from "./recorder";
import { settings } from "./settings";

const HOLD = 400;

/** How the shortcut works here: with holding, pressing only, or not at all. */
const works = signal<"hold" | "press" | "taken">("hold");
export const shortcutMode = computed(() => (settings().shortcut ? works() : "off"));

let pressedAt = 0;
let started = false;

function onKey(pressed: boolean) {
  if (pressed) {
    pressedAt = Date.now();
    started = !busy();
    toggle(true);
  } else if (started && Date.now() - pressedAt > HOLD) {
    stop();
  }
}

async function listen(keystroke: string, current: () => boolean) {
  await Promise.resolve();
  if (!current()) return;
  works.set("hold");
  try {
    // Runs for as long as it listens.
    await Hotkey.listen(keystroke, onKey);
  } catch {
    if (!current()) return;
    // The app may not read the keyboard: the desktop's shortcuts, which
    // report no release.
    const taken = await GlobalShortcut.register(keystroke, () => toggle(true)).catch(() => false);
    if (current()) works.set(taken ? "press" : "taken");
  }
}

export function followShortcut() {
  effect(() => {
    const keystroke = settings().shortcut;
    let live = true;
    GlobalShortcut.unregisterAll();
    Hotkey.stop();
    if (keystroke) void listen(keystroke, () => live);
    return () => {
      live = false;
    };
  });
}
