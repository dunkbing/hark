// Recording into notes: from the app's button, the global shortcut or the
// command line. Also transcribing files, which takes the recorder's place.
import { basename, extname } from "path";
import { fileURLToPath } from "url";
import { computed, effect, Notifications, signal } from "nsh";
import { FileDialog } from "nsh/desktop";
import { Insert, Recorder, type RecordingState, type Segment, type Transcript, Videos } from "dictation";
import { notify } from "../ui/overlays";
import { inSettings, openSettings } from "../views/route";
import { ready } from "./languages";
import { access, SHORT, startTrial } from "./license";
import { backUp, createNote, isEmpty, noteById, removeNote, select, updateNote, withSpeech } from "./notes";
import { closePlayer } from "./player";
import { settings } from "./settings";
import { replacer, terms } from "./words";

interface Session {
  noteId: string;
  /** Seconds the note held before: a recording can go on in the same note. */
  offset: number;
  /** Made for this recording: it goes again when nothing was said. */
  fresh: boolean;
  /** The trial is over and there is no license: it ends by itself. */
  short: boolean;
  /** The file being transcribed; not a recording. */
  file?: string;
}

/** The notification shown while a quick capture runs. */
const NOTICE = "recording";

const session = signal<Session | null>(null);
const state = signal<() => RecordingState>(() => ({ phase: "idle", settled: [], open: [], language: null, progress: null }));
const level = signal<() => number>(() => 0);
const seconds = signal(0);
/** What the last quick capture said. */
let last = "";
const fetching = signal<number | null>(null);

export const phase = computed(() => state()().phase);
export const busy = computed(() => session() !== null);
/** The name of the file being transcribed. */
export const fileName = () => session()?.file ?? null;
/** How much of it is done, from 0 to 1, when that is known. */
export const progress = () => fetching() ?? state()().progress;
/** Its sound is on its way from the web. */
export const isFetching = () => fetching() !== null;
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
      backUp(note.id, { body: withSpeech(note.body, settledSegments(), s.offset), seconds: s.offset + seconds() });
    }
  }, 10_000);
  return () => {
    clearInterval(tick);
    clearInterval(copy);
  };
});

/** The transcript with the user's replacements. */
function corrected(transcript: Transcript | null) {
  if (!transcript) return null;
  const replace = replacer(settings().vocabulary);
  return { ...transcript, text: replace(transcript.text), segments: transcript.segments.map((s) => ({ ...s, text: replace(s.text) })) };
}

/** Throws a quick capture away: also with the shortcut's own keys, still held. */
const cancelKeys = () => ["escape", ...(settings().shortcut.includes("+") ? [settings().shortcut.replace(/[^+]+$/, "escape")] : [])];

const paste = (text: string) =>
  Insert.paste(text, settings().insert === "pasteShift").catch((error) => notify(`${error.message} The text is on the clipboard.`));

/** Pastes what the last quick capture said once more. */
export const pasteAgain = () => (last ? paste(last) : notify("There is no dictation to paste yet."));

/** Records into the note `noteId`, or a new one. */
export async function record(options: { noteId?: string; quick?: boolean } = {}) {
  if (session()) return;
  if (!ready().length) {
    openSettings("languages");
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
      .then((given) => given === "granted" && session() && Notifications.show({ id: NOTICE, title: "Hark is recording", body: "Press the shortcut again to stop, or Esc to throw it away.", silent: true }))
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
    const transcript = corrected(await Recorder.start({
      languages: ready().includes(language) ? [language] : ready(),
      microphone: microphone || null,
      computer,
      vocabulary: terms(settings().vocabulary),
      keepFor: settings().keepSound ? note.id : null,
      offset: note.seconds,
      cancelKeys: options.quick ? cancelKeys() : [],
    }));
    if (transcript?.interrupted) notify("The microphone was disconnected, so the recording ended. What was said is kept.");
    if (transcript?.segments.length) {
      const said = shift(transcript.segments, note.seconds);
      updateNote(note.id, (n) => ({
        body: withSpeech(n.body, said, n.seconds),
        seconds: n.seconds + transcript.seconds,
        language: transcript.language,
      }));
      if (options.quick) {
        last = transcript.text;
        if (settings().insert !== "off") await paste(last);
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
export const discard = () => (isFetching() ? Videos.cancel() : Recorder.cancel());

export function toggle(quick: boolean) {
  if (fileName()) notify("Hark is transcribing a file. Record once it is done.");
  else if (session()) stop();
  else void record({ quick });
}

const AUDIO = ["mp3", "m4a", "aac", "wav", "flac", "ogg", "oga", "opus", "aiff", "aif", "caf", "mka"];
const VIDEO = ["mp4", "m4v", "mov", "mkv", "webm"];

/** Files still to transcribe, after the one in hand. */
const queue: string[] = [];

/** Asks for audio or video files and transcribes them. */
export async function chooseFiles() {
  const paths = await FileDialog.openFiles({
    title: "Transcribe files",
    filters: [{ name: "Audio and video", extensions: [...AUDIO, ...VIDEO] }],
  });
  await transcribe(paths);
}

/** Transcribes dropped files, given as `file:` URLs. */
export function dropFiles(uris: readonly string[]) {
  const paths = uris.filter((u) => u.startsWith("file:")).map((u) => fileURLToPath(u));
  const known = paths.filter((p) => [...AUDIO, ...VIDEO].includes(extname(p).slice(1).toLowerCase()));
  if (known.length < paths.length) notify("Hark takes audio and video files only.");
  return transcribe(known);
}

/** Transcribes each file into a note of its own, one after the other. */
export async function transcribe(paths: readonly string[]) {
  if (!paths.length) return;
  if (!ready().length) {
    openSettings("languages");
    return notify("Pick the language spoken in the file first.");
  }
  if (session() && !fileName()) return notify("Stop the recording before transcribing a file.");
  queue.push(...paths);
  // The run in hand takes them too.
  if (session()) return;
  inSettings.set(false);
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) await transcribeOne(path);
}

async function transcribeOne(path: string) {
  const file = basename(path);
  const note = createNote();
  updateNote(note.id, { title: basename(path, extname(path)) });
  begin(note.id, file);
  // Cancelled: the files after it too.
  if (!(await recognize(note.id, path, file))) queue.length = 0;
}

function begin(noteId: string, file: string) {
  startTrial();
  session.set({ noteId, offset: 0, fresh: true, short: false, file });
  closePlayer();
  select(noteId);
}

/** Writes what is said in a file into the note, or removes the note; `false` when cancelled. */
async function recognize(noteId: string, path: string, file: string, link?: string) {
  const { language, keepSound } = settings();
  let kept = false;
  try {
    const transcript = corrected(await Recorder.transcribe({
      path,
      languages: ready().includes(language) ? [language] : ready(),
      vocabulary: terms(settings().vocabulary),
      keepFor: keepSound ? noteId : null,
      atMost: access() === "ended" ? SHORT : null,
    }));
    if (!transcript) return false;
    if (transcript.segments.length) {
      const { segments, seconds, language } = transcript;
      const from = link && `[${link}](${link})`;
      updateNote(noteId, (n) => ({
        body: from && !n.body.trim() ? `${from}\n\n${withSpeech("", segments, 0)}` : withSpeech(n.body, segments, 0),
        seconds,
        language,
      }));
      kept = true;
    } else {
      notify(`No speech was heard in “${file}”.`);
    }
  } catch (error) {
    notify(`“${file}”: ${error instanceof Error ? error.message : error}`);
  } finally {
    finish(noteId, kept);
  }
  return true;
}

function finish(noteId: string, kept: boolean) {
  session.set(null);
  const after = noteById(noteId);
  // What the user wrote meanwhile stays.
  if (!kept && after && !after.body.trim()) removeNote(noteId);
}

const canFetch = signal(false);
/** Whether videos on the web can be transcribed: with the user's own yt-dlp. */
export const videos = () => canFetch();
export const findVideos = async () => canFetch.set(await Videos.available());

/** Fetches a video's sound and transcribes it into a note of its own. */
export async function transcribeVideo(link: string) {
  if (!ready().length) {
    openSettings("languages");
    return notify("Pick the language spoken in the video first.");
  }
  if (session()) return notify(fileName() ? "Hark is transcribing already. Try again once it is done." : "Stop the recording before transcribing a video.");
  const note = createNote();
  updateNote(note.id, { title: "Video" });
  begin(note.id, link);
  fetching.set(0);
  try {
    const video = await Videos.fetch(link, (done) => fetching.set(done));
    fetching.set(null);
    if (!video) return finish(note.id, false);
    updateNote(note.id, { title: video.title || "Video" });
    session.set({ ...session()!, file: video.title || link });
    await recognize(note.id, video.path, video.title || link, link);
  } catch (error) {
    notify(error);
    finish(note.id, false);
  } finally {
    fetching.set(null);
    void Videos.clear().catch(() => undefined);
  }
}
