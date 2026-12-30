// The app's shortcuts, in one place: they are bound in `App.tsx` and shown in
// the menus, the tooltips and Settings.
import { platform } from "nsh";

const mac = platform.os === "macos";

export const KEYS = {
  palette: { keys: "mod+k", title: "Go to a note or a command" },
  newNote: { keys: "mod+n", title: "New note" },
  record: { keys: "mod+r", title: "Record or stop" },
  play: { keys: "mod+p", title: "Play from the cursor, or pause" },
  files: { keys: "mod+o", title: "Transcribe files" },
  link: { keys: "mod+shift+o", title: "Transcribe a YouTube link" },
  search: { keys: "mod+f", title: "Search notes" },
  next: { keys: "ctrl+tab", title: "Next note" },
  previous: { keys: "ctrl+shift+tab", title: "Previous note" },
  ask: { keys: "mod+shift+a", title: "Ask your agent" },
  source: { keys: "mod+shift+m", title: "Switch between formatted text and Markdown" },
  copy: { keys: "mod+shift+c", title: "Copy the note" },
  remove: { keys: "mod+backspace", title: "Delete the note, while not typing" },
  list: { keys: mac ? "ctrl+cmd+s" : "ctrl+alt+s", title: "Show or hide the sidebar" },
  agent: { keys: mac ? "alt+cmd+i" : "ctrl+alt+i", title: "Show or hide the agent" },
  settings: { keys: "mod+,", title: "Settings" },
} as const;

export type KeyName = keyof typeof KEYS;

type Place = "search" | "note" | "ask";
const places: Partial<Record<Place, () => void>> = {};

/** Says how to put the keyboard focus on a part of the window. */
export const focusable = (place: Place, focus: () => void) => void (places[place] = focus);
/** Moves the focus there, once what was just asked to show is there. */
export const focus = (place: Place) => void setTimeout(() => places[place]?.(), 50);
