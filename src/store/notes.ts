// The notes: in memory here, each written to its own file soon after a change.
import { computed, signal } from "nsh";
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
  all.set(found.sort((a, b) => b.created - a.created));
}

export function createNote(): Note {
  const note: Note = {
    id: crypto.randomUUID(),
    title: "",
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

export const isEmpty = (n: Note) => !n.title && !n.body.trim() && !n.segments.length && !n.replies.length;

/** The title, or the first words of a note without one. */
export function titleOf(n: Note) {
  if (n.title.trim()) return n.title;
  const text = (n.body.trim() || n.segments[0]?.text || "").split("\n")[0] ?? "";
  const words = text.split(/\s+/).slice(0, 8).join(" ");
  if (!words) return "New note";
  return words.length < text.length ? `${words.replace(/[.,;:]$/, "")}…` : words;
}

export const hasOthers = (segments: readonly Segment[]) => segments.some((s) => !s.mine);

/** `4:05`, `1:02:09`. */
export function clock(seconds: number) {
  const s = Math.floor(seconds);
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  return h ? `${h}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** The transcript as text: with times and speakers when several people speak. */
export function transcriptText(n: Note) {
  const others = hasOthers(n.segments);
  return n.segments
    .map((s) => (others ? `[${clock(s.start)}] ${s.mine ? "Me" : "Others"}: ${s.text}` : s.text))
    .join("\n\n");
}

/** The whole note as Markdown. */
export function markdown(n: Note) {
  const parts = [`# ${titleOf(n)}`, new Date(n.created).toLocaleString()];
  if (n.body.trim()) parts.push("## Notes", n.body.trim());
  for (const r of n.replies) parts.push(`## ${r.title} (${r.agent})`, r.text);
  if (n.segments.length) parts.push("## Transcript", transcriptText(n));
  return `${parts.join("\n\n")}\n`;
}
