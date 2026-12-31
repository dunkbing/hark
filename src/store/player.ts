// Playing a note's sound, one at a time.
import { pathToFileURL } from "url";
import { AudioPlayer, signal } from "nsh";
import { t } from "nsh/i18n";
import { Notes } from "dictation";
import { notify } from "../ui/overlays";

interface Playing {
  noteId: string;
  player: AudioPlayer;
}

const current = signal<Playing | null>(null);
const at = signal(0);
const running = signal(false);

export const playingNote = () => current()?.noteId ?? null;
export const position = () => at();
export const isRunning = () => running();

function play(player: AudioPlayer) {
  running.set(true);
  player.play().catch((error) => {
    running.set(false);
    notify(error);
  });
}

/** Plays a note's sound from `seconds` on. */
export async function playFrom(noteId: string, seconds: number) {
  let playing = current();
  if (playing?.noteId !== noteId) {
    closePlayer();
    const path = await Notes.sound(noteId);
    if (!path) return notify(t("bar.no_sound"));
    const player = new AudioPlayer(pathToFileURL(path).href);
    player.on("progress", ({ currentTime }) => at.set(currentTime));
    player.on("end", () => running.set(false));
    playing = { noteId, player };
    current.set(playing);
  }
  at.set(seconds);
  playing.player.seek(seconds);
  play(playing.player);
}

export function seek(seconds: number) {
  at.set(seconds);
  current()?.player.seek(seconds);
}

export function playOrPause() {
  const playing = current();
  if (!playing) return;
  if (running()) {
    playing.player.pause();
    running.set(false);
  } else {
    if (playing.player.state === "ended") playing.player.seek(0);
    play(playing.player);
  }
}

export function closePlayer() {
  current()?.player.dispose();
  current.set(null);
  running.set(false);
  at.set(0);
}
