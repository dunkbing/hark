import { computed, linkedSignal, signal, windowSize } from "nsh";
import { selected } from "../store/notes";

/** Settings are open, in a dialog. */
export const inSettings = signal(false);
export const settingsTab = signal<"general" | "languages" | "shortcuts" | "license">("general");
export function openSettings(tab: ReturnType<typeof settingsTab> = "general") {
  settingsTab.set(tab);
  inSettings.set(true);
}

/** The list and the note are side by side; otherwise one at a time. */
export const wide = () => windowSize().width >= 760;
/** The agent has a column of its own; otherwise it is a tab of the note. */
export const roomy = () => windowSize().width >= 1080;

const shown = computed(() => selected()?.id);
/** Which part of a note shows where there is no room for both; another note opens on its text. */
export const part = linkedSignal<"note" | "agent">(() => (shown(), "note"));
