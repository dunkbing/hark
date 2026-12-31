// What the Rust side says went wrong, in the language of the app. It speaks
// English: a message is known by the English text of its `said.` translation,
// which `ext/dictation/tests/said.rs` compares with the sources.
import { t, type TranslationKey } from "nsh/i18n";

/** Told apart in this order: a text that another begins with comes after it. */
const SAID = [
  "notes_read", "note_save", "sound_delete", "note_delete", "carry_over", "already_recording", "recognizer_stopped",
  "no_microphone", "unheard", "computer_sound", "record", "keep", "enter_command", "choose_agent", "not_installed",
  "pdf_save", "pdf_make", "no_command", "command_add", "command_remove", "clipboard", "paste", "accessibility", "put_back",
  "open_file", "no_sound", "damaged_why", "damaged", "read_sound", "load_language", "choose_language", "not_a_link", "live",
  "yt_dlp_start", "yt_dlp", "download", "download_damaged", "downloading", "remove_language", "create",
  "not_started", "failed", "no_answer",
] as const;

const text = t as unknown as (key: TranslationKey, options?: Record<string, string>) => string;
const HOLE = /%\{(\w+)\}/g;

const patterns = SAID.map((name) => {
  const key = `said.${name}` as const;
  const english = text(key, { locale: "en" });
  const parts = english.split(/%\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return { key, holes: [...english.matchAll(HOLE)].map((m) => m[1] ?? ""), is: new RegExp(`^${parts.join("([^]*?)")}$`) };
});

/** `error` as the user reads it; what is not known stays as it is. */
export function said(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  for (const { key, holes, is } of patterns) {
    const found = is.exec(message);
    if (found) return text(key, Object.fromEntries(holes.map((hole, i) => [hole, found[i + 1] ?? ""])));
  }
  return message;
}
