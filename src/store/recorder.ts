// Recording into notes: from the app's button, the global shortcut or the
// command line.
import { computed, effect, Notifications, signal } from "nsh";
import { Insert, Recorder, type RecordingState, type Segment } from "dictation";
import { notify } from "../ui/overlays";
import { inSettings } from "../views/route";
import { ready } from "./languages";
import { access, SHORT, startTrial } from "./license";
import { backUp, createNote, isEmpty, noteById, removeNote, select, updateNote } from "./notes";
import { closePlayer } from "./player";
import { settings, vocabulary } from "./settings";

interface Session {
  noteId: string;
  /** Seconds the note held before: a recording can go on in the same note. */
  offset: number;
  /** Made for this recording: it goes again when nothing was said. */
  fresh: boolean;
  /** The trial is over and there is no license: it ends by itself. */
  short: boolean;
}

/** The notification shown while a quick capture runs. */
const NOTICE = "recording";

const session = signal<Session | null>(null);
const state = signal<() => RecordingState>(() => ({ phase: "idle", settled: [], open: [], language: null }));
const level = signal<() => number>(() => 0);
const seconds = signal(0);

export const phase = computed(() => state()().phase);
export const busy = computed(() => session() !== null);
export const elapsed = () => seconds();
export const loudness = () => level()();
export const recordingNote = () => session()?.noteId ?? null;

export async function loadRecorder() {
  const [liveState, liveLevel] = await Promise.all([Recorder.state(), Recorder.level()]);
  state.set(liveState);
  level.set(liveLevel);
}

const shift = (all: readonly Segment[], by: number) =>
  by ? all.map((s) => ({ ...s, start: s.start + by, end: s.end + by })) : [...all];

/** What was said so far in the running recording: settled, then still open. */
export const settledSegments = computed(() => shift(state()().settled, session()?.offset ?? 0));
export const openSegments = computed(() => shift(state()().open, session()?.offset ?? 0));

// The clock, and every so often a copy on disk.
effect(() => {
  if (phase() !== "recording") return;
  const from = Date.now();
  const tick = setInterval(() => {
    seconds.set(Math.floor((Date.now() - from) / 1000));
    if (session()?.short && seconds() >= SHORT) {
      stop();
      notify(`Without a license a recording ends after ${SHORT / 60} minutes. You can record more, or buy a license in Settings.`);
    }
  }, 250);
  const copy = setInterval(() => {
    const s = session();
    const note = s && noteById(s.noteId);
    if (note && settledSegments().length) {
      backUp(note.id, { segments: [...note.segments, ...settledSegments()], seconds: s.offset + seconds() });
    }
  }, 10_000);
  return () => {
    clearInterval(tick);
    clearInterval(copy);
  };
});

/** Records into the note `noteId`, or a new one. */
export async function record(options: { noteId?: string; quick?: boolean } = {}) {
  if (session()) return;
  if (!ready().length) {
    inSettings.set(true);
    return notify("Pick a language to record in first.");
  }
  inSettings.set(false);
  const existing = options.noteId ? noteById(options.noteId) : undefined;
  const note = existing ?? createNote();
  startTrial();
  const short = access() === "ended";
  session.set({ noteId: note.id, offset: note.seconds, fresh: !existing, short });
  seconds.set(0);
  // It would record itself.
  closePlayer();
  select(note.id);
  if (options.quick) {
    void Notifications.requestPermission()
      // Granted later than the recording ended, there is nothing to show.
      .then((given) => given === "granted" && session() && Notifications.show({ id: NOTICE, title: "Hark is recording", body: "Press the shortcut again to stop.", silent: true }))
      .catch(() => undefined);
  }
  const { language, microphone } = settings();
  // A quick capture is the user's own words, for the app they are in.
  const wanted = settings().computer && !options.quick;
  const computer = wanted && !short;
  if (wanted && short) notify("Only the microphone is recorded: the computer's audio needs a license, in Settings.");
  if (computer) {
    void Recorder.microphones().then((all) => all.length || notify("No microphone is connected, so only the computer's audio is recorded."), () => undefined);
  }
  try {
    const transcript = await Recorder.start({
      languages: ready().includes(language) ? [language] : ready(),
      microphone: microphone || null,
      computer,
      vocabulary: vocabulary(),
      keepFor: settings().keepSound ? note.id : null,
      offset: note.seconds,
    });
    if (transcript?.interrupted) notify("The microphone was disconnected, so the recording ended. What was said is kept.");
    if (transcript?.segments.length) {
      const said = shift(transcript.segments, note.seconds);
      updateNote(note.id, (n) => ({
        segments: [...n.segments, ...said],
        seconds: n.seconds + transcript.seconds,
        language: transcript.language,
      }));
      if (options.quick && settings().insert !== "off") {
        await Insert.paste(transcript.text, settings().insert === "pasteShift").catch((error) =>
          notify(`${error.message} The text is on the clipboard.`),
        );
      }
    } else if (transcript && !transcript.interrupted) {
      notify("Nothing was heard. Check the microphone in Settings.");
    }
  } catch (error) {
    notify(error);
  } finally {
    const s = session();
    session.set(null);
    if (options.quick) Notifications.close(NOTICE);
    const after = noteById(note.id);
    if (s?.fresh && after && isEmpty(after)) removeNote(note.id);
  }
}

export const stop = () => Recorder.stop();
export const discard = () => Recorder.cancel();
export const toggle = (quick: boolean) => (session() ? stop() : void record({ quick }));
