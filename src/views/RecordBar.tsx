import { effect, signal, Text, View } from "nsh";
import { Button as Base, Slider } from "nsh/base";
import { languageName, ready } from "../store/languages";
import { busy, discard, elapsed, fileName, isFetching, loudness, phase, progress, record, stop } from "../store/recorder";
import { closePlayer, isRunning, playingNote, playOrPause, position, seek } from "../store/player";
import { change, settings } from "../store/settings";
import { clock, noteById } from "../store/notes";
import { Button, IconButton } from "../ui/button";
import { Select } from "../ui/fields";
import { Icon } from "../ui/icon";
import { playHere } from "./NoteEditor";
import { wide } from "./route";

/** The bar under a note: starts a recording, or shows and ends the running one. */
export function RecordBar(props: { noteId?: string; resumes?: boolean }) {
  const playing = () => props.noteId !== undefined && playingNote() === props.noteId;
  return (
    <View class="h-16 flex-row items-center border-t border-border bg-background px-4">
      <If when={busy()} else={playing() ? <Player /> : <Start noteId={props.noteId} resumes={props.resumes} />}>
        {fileName() ? <Reading /> : <Running />}
      </If>
    </View>
  );
}

const PILL =
  "h-10 flex-row items-center gap-2.5 rounded-full px-5 transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none";

function Start(props: { noteId?: string; resumes?: boolean }) {
  const languages = () => [
    ...(ready().length > 1 ? [{ value: "auto", title: "Detect language" }] : []),
    ...ready().map((code) => ({ value: code, title: languageName(code) })),
  ];
  const language = () => (ready().includes(settings().language) ? settings().language : ready().length > 1 ? "auto" : (ready()[0] ?? ""));
  return (
    <View class="flex-1 flex-row items-center justify-between gap-2">
      <Base
        onPress={() => void record(props.noteId ? { noteId: props.noteId } : {})}
        class={`${PILL} bg-record hover:bg-record/90 active:bg-record/80`}
      >
        <Icon name="mic" class="tint-record-foreground" />
        <Text class="text-sm font-semibold text-record-foreground">{props.resumes ? "Record more" : "Record"}</Text>
      </Base>
      <View class="min-w-0 flex-row items-center gap-1">
        <If when={props.resumes ? props.noteId : undefined}>
          {(id) => <IconButton icon="play" label="Play from the cursor" keys="play" onPress={() => playHere(id())} />}
        </If>
        <Select
          plain
          icon={settings().computer ? "headphones" : "mic"}
          label="What to record"
          value={settings().computer ? "call" : "mic"}
          items={[
            { value: "mic", title: wide() ? "Microphone" : "Mic" },
            { value: "call", title: wide() ? "Mic + computer audio" : "Mic + audio" },
          ]}
          onChange={(value) => change({ computer: value === "call" })}
        />
        <If when={ready().length > 1}>
          <Select plain label="Language" value={language()} items={languages()} onChange={(value) => change({ language: value })} />
        </If>
      </View>
    </View>
  );
}

function Running() {
  const recording = () => phase() === "recording";
  return (
    <View class="flex-1 flex-row items-center gap-4">
      <Base
        onPress={stop}
        disabled={!recording()}
        class={`${PILL} bg-foreground hover:bg-foreground/90 active:bg-foreground/80 disabled:opacity-50`}
      >
        <Icon small name="square" class="tint-background" />
        <Text class="text-sm font-semibold text-background">Stop</Text>
      </Base>
      <Text class="w-14 text-sm font-medium tabular-nums text-foreground">{clock(elapsed())}</Text>
      <If when={recording()} else={<Text class="flex-1 text-[13px] text-muted-foreground">{phase() === "finishing" ? "Finishing the text…" : "Opening the microphone…"}</Text>}>
        <Wave />
      </If>
      <IconButton icon="trash" label="Discard recording" onPress={discard} disabled={!recording()} />
    </View>
  );
}

function Reading() {
  const done = () => progress();
  return (
    <View class="flex-1 flex-row items-center gap-4">
      <View class="min-w-0 flex-1 gap-1.5">
        <View class="flex-row items-center justify-between gap-3">
          <Text class="min-w-0 flex-1 text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{`${isFetching() ? "Getting the sound of" : "Transcribing"} ${fileName()}`}</Text>
          <If when={done() !== null}>
            <Text class="text-[13px] font-medium tabular-nums text-foreground">{`${Math.floor((done() ?? 0) * 100)}%`}</Text>
          </If>
        </View>
        <If when={done() !== null}>
          <View
            role="progressbar"
            accessibilityLabel="Transcribed"
            accessibilityValue={{ min: 0, max: 100, now: Math.floor((done() ?? 0) * 100) }}
            class="h-1 overflow-hidden rounded-full bg-muted"
          >
            <View class="h-1 rounded-full bg-primary" style={{ width: `${(done() ?? 0) * 100}%` }} />
          </View>
        </If>
      </View>
      <Button label="Cancel" onPress={discard} />
    </View>
  );
}

function Player() {
  const length = () => noteById(playingNote() ?? "")?.seconds ?? 0;
  return (
    <View class="flex-1 flex-row items-center gap-3">
      <IconButton icon={isRunning() ? "pause" : "play"} label={isRunning() ? "Pause" : "Play"} keys="play" onPress={playOrPause} />
      <Text class="text-[13px] tabular-nums text-foreground">{clock(position())}</Text>
      <Slider
        min={0}
        max={Math.max(1, length())}
        step={1}
        value={Math.min(position(), length())}
        onChange={({ value }) => typeof value === "number" && seek(value)}
        accessibilityLabel="Position"
        class="h-6 min-w-0 flex-1 justify-center"
        trackClass="h-1 rounded-full bg-muted"
        rangeClass="h-1 rounded-full bg-primary"
        thumbClass="size-3.5 rounded-full bg-primary focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Text class="text-[13px] tabular-nums text-muted-foreground">{clock(length())}</Text>
      <IconButton icon="x" label="Close player" onPress={closePlayer} />
    </View>
  );
}

const BARS = Array.from({ length: 48 }, (_, i) => i);

/** The last few seconds of sound, newest at the right. */
function Wave() {
  const levels = signal<number[]>(BARS.map(() => 0));
  effect(() => {
    const push = setInterval(() => levels.update((l) => [...l.slice(1), loudness()]), 80);
    return () => clearInterval(push);
  });
  return (
    <View class="h-8 min-w-0 flex-1 flex-row items-center justify-end gap-[3px] overflow-hidden">
      <Each of={BARS}>
        {(i) => <View class="w-[3px] shrink-0 rounded-full bg-record" style={{ height: 3 + (levels()[i()] ?? 0) * 27, opacity: 0.35 + (i() / BARS.length) * 0.65 }} />}
      </Each>
    </View>
  );
}
