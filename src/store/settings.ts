// The user's choices, kept in the app's storage.
import { signal, Storage } from "nsh";

export interface Settings {
  /** The language the app is shown in; `""` for the system's. */
  appLanguage: "" | "en" | "vi" | "ja";
  /** The languages the user speaks, by code; the first wins when unclear. */
  languages: string[];
  /** The one to recognize, or `"auto"` to detect among `languages`. */
  language: string;
  /** The microphone's id; `""` for the system's default one. */
  microphone: string;
  /** Record what the computer plays as well. */
  computer: boolean;
  /** Keep the sound next to the transcript. */
  keepSound: boolean;
  /** The global shortcut, as `keymap` writes it; `""` for none. */
  shortcut: string;
  /** What a recording started with the shortcut does with its text, besides the note. */
  insert: "off" | "paste" | "pasteShift";
  /** Pastes the last dictation again, in any app; `""` for none. */
  again: string;
  /** Names, terms and replacements, one per line (`words.ts`). */
  vocabulary: string;
  /** The agent's id, or `"custom"`. */
  agent: string;
  /** The shell command of the custom agent. */
  agentCommand: string;
  /** The `tinyscribe` command is there for agents to use. */
  command: boolean;
  /** The list beside the note, where there is room. */
  showList: boolean;
  /** The agent beside the note, where there is room. */
  agentPanel: boolean;
  /** Edit notes as the Markdown they are, not as formatted text. */
  source: boolean;
  /** Vim's keys in that Markdown. */
  vim: boolean;
  /** When the user was last asked to donate; `0` for not yet. */
  askedToDonate: number | "never";
}

const DEFAULTS: Settings = {
  appLanguage: "",
  languages: [],
  language: "auto",
  microphone: "",
  computer: false,
  keepSound: true,
  shortcut: "ctrl+shift+space",
  insert: "paste",
  again: "ctrl+alt+v",
  vocabulary: "",
  agent: "",
  agentCommand: "",
  command: false,
  showList: true,
  agentPanel: false,
  source: false,
  vim: false,
  askedToDonate: 0,
};

const KEY = "settings";
const stored = signal<Settings>(DEFAULTS);

export const settings = () => stored();

export async function loadSettings() {
  const text = await Storage.getItem(KEY);
  if (text) stored.set({ ...DEFAULTS, ...(JSON.parse(text) as Partial<Settings>) });
}

export function change(some: Partial<Settings>) {
  stored.set({ ...stored(), ...some });
  void Storage.setItem(KEY, JSON.stringify(stored()));
}
