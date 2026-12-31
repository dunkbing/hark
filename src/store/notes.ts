// The notes: in memory here, each written to its own file soon after a change.
import { computed, locale, signal } from "nsh";
import { availableLocales, t } from "nsh/i18n";
import { Notes, type Note, type Segment } from "dictation";
import { notify } from "../ui/overlays";

const all = signal<Note[]>([]);
const current = signal<string | null>(null);

/** Every note, newest first. */
export const notes = () => all();
export const selected = computed(() => all().find((n) => n.id === current()) ?? null);
export const select = (id: string | null) => current.set(id);
export const noteById = (id: string) => all().find((n) => n.id === id);

export async function loadNotes() {
  const found = await Notes.all();
  all.set(found.map(merged).sort((a, b) => b.created - a.created));
}

/** Notes used to keep their transcript beside the text. The file changes with the next edit. */
const merged = (n: Note): Note =>
  n.segments.length ? { ...n, body: [n.body.trim(), transcript(n.segments)].filter(Boolean).join("\n\n"), segments: [] } : n;

/** The title of a note that is written, until it is given another. */
export const untitled = () => t("untitled");
/** It stays none when the app changes its language. */
const UNTITLED = new Set(availableLocales().map((tag) => t("untitled", { locale: tag })));
export const isUntitled = (n: Note) => UNTITLED.has(n.title);

export function createNote(title = ""): Note {
  const note: Note = {
    id: crypto.randomUUID(),
    title,
    created: Date.now(),
    body: "",
    segments: [],
    seconds: 0,
    language: "",
    replies: [],
  };
  all.set([note, ...all()]);
  return note;
}

const waiting = new Map<string, ReturnType<typeof setTimeout>>();

const write = (note: Note) => Notes.save(note).catch(notify);

export function updateNote(id: string, change: Partial<Note> | ((note: Note) => Partial<Note>)) {
  all.set(all().map((n) => (n.id === id ? { ...n, ...(typeof change === "function" ? change(n) : change) } : n)));
  clearTimeout(waiting.get(id));
  // Typing writes once it rests.
  waiting.set(id, setTimeout(() => flush(id), 500));
}

function flush(id: string) {
  clearTimeout(waiting.get(id));
  waiting.delete(id);
  const note = noteById(id);
  return note ? write(note) : Promise.resolve();
}

/** Writes what is not written yet: before the app quits. */
export const flushNotes = () => Promise.all([...waiting.keys()].map(flush));

/** Writes a copy of a note whose recording still runs, so a crash loses little. */
export function backUp(id: string, change: Partial<Note>) {
  const note = noteById(id);
  if (note) void write({ ...note, ...change });
}

export function removeNote(id: string) {
  clearTimeout(waiting.get(id));
  waiting.delete(id);
  all.set(all().filter((n) => n.id !== id));
  if (current() === id) current.set(null);
  // A note that was never written has no file.
  Notes.remove(id).catch(() => undefined);
}

const isNamed = (n: Note) => !!n.title.trim() && !isUntitled(n);
export const isEmpty = (n: Note) => !isNamed(n) && !n.body.trim() && !n.replies.length;

/** The title, or the first words of a note without one. */
export function titleOf(n: Note) {
  if (isUntitled(n)) return untitled();
  if (n.title.trim()) return n.title;
  const line = n.body.split("\n").find((l) => l.trim()) ?? "";
  // Without its Markdown, and without when and by whom it was said.
  const text = line
    .replace(/^\s*(#+|[-*+>]|\d+[.)])\s+(\[[ x]\]\s+)?/, "")
    .replace(/^\*\*\[[\d:]+\][^*]*\*\*\s*/, "")
    .replace(/\\(?=[^\w\s])|\*\*|`/g, "");
  const words = text.split(/\s+/).slice(0, 8).join(" ");
  if (!words) return untitled();
  return words.length < text.length ? `${words.replace(/[.,;:]$/, "")}…` : words;
}

/** `4:05`, `1:02:09`. */
export function clock(seconds: number) {
  const s = Math.floor(seconds);
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  return h ? `${h}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** `[00:18]`, which sorts and lines up. */
const stamp = (seconds: number) => clock(seconds).padStart(5, "0");

/** Speech as Markdown, a line for each time someone speaks: `- **[00:18] Others:** Agreed.` */
export function transcript(segments: readonly Segment[]) {
  // One voice needs no name.
  const named = segments.some((s) => !s.mine);
  return segments
    .map((s) => `- **[${stamp(s.start)}]${named ? ` ${t(s.mine ? "note_view.me" : "note_view.others")}:` : ""}** ${s.text.trim().replace(/[\\`*_<]/g, "\\$&")}`)
    .join("\n");
}

/** The note's text with a recording after it, under a heading when there is text already. */
export function withSpeech(body: string, segments: readonly Segment[], from: number) {
  const said = transcript(segments);
  if (!said || !body.trim()) return said || body;
  const time = new Date().toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });
  return `${body.trimEnd()}\n\n## ${stamp(from)} — ${t("note_view.recorded", { time })}\n\n${said}`;
}

/** The time of the last line of the transcript that starts in `text`, in seconds. */
export function timeBefore(text: string) {
  const found = [...text.matchAll(/\[(\d+(?::\d\d)+)\]|^(?:#+ )?(\d+(?::\d\d)+) —/gm)].at(-1);
  return (found?.[1] ?? found?.[2] ?? "0").split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
}

/** The note as Markdown, without what agents answered. */
export function markdown(n: Note) {
  const body = n.body.trim();
  // Its first line may be its title.
  const parts = !isNamed(n) && body.startsWith("# ") ? [] : [`# ${titleOf(n)}`];
  parts.push(new Date(n.created).toLocaleString(locale()));
  if (body) parts.push(body);
  return `${parts.join("\n\n")}\n`;
}
