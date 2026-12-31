// The app's shortcuts, in one place: they are bound in `App.tsx` and shown in
// the menus, the tooltips and Settings.
import { platform } from "nsh";
import { t } from "nsh/i18n";

const mac = platform.os === "macos";

export const KEYS = {
  palette: { keys: "mod+k" },
  newNote: { keys: "mod+n" },
  record: { keys: "mod+r" },
  play: { keys: "mod+p" },
  files: { keys: "mod+o" },
  link: { keys: "mod+shift+o" },
  search: { keys: "mod+f" },
  next: { keys: "ctrl+tab" },
  previous: { keys: "ctrl+shift+tab" },
  ask: { keys: "mod+shift+a" },
  source: { keys: "mod+shift+m" },
  copy: { keys: "mod+shift+c" },
  remove: { keys: "mod+backspace" },
  list: { keys: mac ? "ctrl+cmd+s" : "ctrl+alt+s" },
  agent: { keys: mac ? "alt+cmd+i" : "ctrl+alt+i" },
  settings: { keys: "mod+," },
} as const;

export type KeyName = keyof typeof KEYS;

/** What the shortcut does. */
export const keyTitle = (name: KeyName) => t(`keys.${name}`);

type Place = "search" | "note" | "ask";
const places: Partial<Record<Place, () => void>> = {};

/** Says how to put the keyboard focus on a part of the window. */
export const focusable = (place: Place, focus: () => void) => void (places[place] = focus);
/** Moves the focus there, once what was just asked to show is there. */
export const focus = (place: Place) => void setTimeout(() => places[place]?.(), 50);
