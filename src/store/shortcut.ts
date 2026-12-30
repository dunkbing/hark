// The global shortcuts. The first, pressed, starts or stops a recording; held,
// it records until released. The other pastes the last dictation again.
import { computed, effect, lifecycle, platform, signal } from "nsh";
import { GlobalShortcut } from "nsh/desktop";
import { Hotkey, Insert } from "dictation";
import { busy, pasteAgain, stop, toggle } from "./recorder";
import { settings } from "./settings";

const HOLD = 400;

/** How the shortcut works here: with holding, pressing only, or not at all. */
const works = signal<"hold" | "press" | "taken">("hold");
export const shortcutMode = computed(() => (settings().shortcut ? works() : "off"));

/** Whether TinyScribe may use the keyboard in other apps: macOS leaves that to the user. */
export const allowed = signal(true);
export const askToAllow = () => Insert.allowed(true).then(allowed.set);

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
    await Hotkey.listen("capture", keystroke, onKey);
  } catch {
    if (!current()) return;
    // The app may not read the keyboard: the desktop's shortcuts, which
    // report no release.
    const taken = await GlobalShortcut.register(keystroke, () => toggle(true)).catch(() => false);
    if (current()) works.set(taken ? "press" : "taken");
  }
}

export function followShortcut() {
  if (platform.os === "macos") {
    // Read again when the user comes back from System Settings.
    effect(() => {
      if (lifecycle() === "active") void Insert.allowed(false).then(allowed.set);
    });
  }
  effect(() => {
    // Once allowed, holding works too.
    allowed();
    const keystroke = settings().shortcut;
    let live = true;
    if (!keystroke) return;
    void listen(keystroke, () => live);
    return () => {
      live = false;
      GlobalShortcut.unregister(keystroke);
      Hotkey.stop("capture");
    };
  });
  effect(() => {
    allowed();
    const keystroke = settings().again;
    if (!keystroke) return;
    let live = true;
    // Once released, or the app would get its keys with the paste.
    void Hotkey.listen("again", keystroke, (pressed) => void (pressed || pasteAgain())).catch(() => {
      if (live) return GlobalShortcut.register(keystroke, pasteAgain).then(() => undefined, () => undefined);
    });
    return () => {
      live = false;
      GlobalShortcut.unregister(keystroke);
      Hotkey.stop("again");
    };
  });
}
