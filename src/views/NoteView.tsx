import { computed, effect, linkedSignal, List, Text, untracked, View } from "nsh";
import { Button as Base, Input, TitleBar } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { writeFile } from "fs/promises";
import { Insert, Notes, type Note, type Segment } from "dictation";
import { languageName } from "../store/languages";
import { clock, hasOthers, markdown, noteById, removeNote, select, titleOf, transcriptText, updateNote } from "../store/notes";
import { playFrom, playingNote, position } from "../store/player";
import { fileName, openSegments, phase, recordingNote, settledSegments } from "../store/recorder";
import { change, settings } from "../store/settings";
import { IconButton } from "../ui/button";
import { flash } from "../ui/fields";
import { Icon } from "../ui/icon";
import { confirm, Menu, MenuItem, notify } from "../ui/overlays";
import { Segmented } from "../ui/segmented";
import { AgentPanel } from "./AgentPanel";
import { RecordBar } from "./RecordBar";
import { roomy, wide } from "./route";
import { ShowList } from "./Sidebar";

type Tab = "transcript" | "notes" | "agent";

export function NoteView(props: { note: Note }) {
  const live = () => recordingNote() === props.note.id;
  // A note without speech opens where the user writes.
  const id = computed(() => props.note.id);
  const chosen = linkedSignal<Tab>(() => {
    const shown = id();
    // Set once for each note: writing in it must not switch the tab.
    const note = untracked(() => noteById(shown));
    return note?.body && !note.segments.length ? "notes" : "transcript";
  });
  const tab = () => (chosen() === "agent" && roomy() ? "transcript" : chosen());
  const tabs = () => [
    { value: "transcript" as const, label: "Transcript" },
    { value: "notes" as const, label: "My notes" },
    ...(roomy() ? [] : [{ value: "agent" as const, label: "Agent" }]),
  ];
  return (
    <View class="min-w-0 flex-1 flex-row bg-background">
      <View class="min-w-0 flex-1">
        <TitleBar class="h-12">
          <View class="flex-1 flex-row items-center justify-between gap-2 px-3">
            <View class="flex-row items-center gap-1">
              <ShowList />
              <If when={!wide()}>
                <IconButton icon="arrowLeft" label="All notes" onPress={() => select(null)} />
              </If>
              <If when={wide()}>
                <Segmented options={tabs()} value={tab()} onChange={chosen.set} />
              </If>
            </View>
            <View class="flex-row items-center">
              <NoteMenu note={props.note} />
              <If when={roomy() && !settings().showAgent}>
                <IconButton icon="panelRight" label="Show agent" onPress={() => change({ showAgent: true })} />
              </If>
            </View>
          </View>
        </TitleBar>
        <Heading note={props.note} live={live()} />
        <If when={!wide()}>
          <View class="flex-row px-5 pb-3">
            <Segmented options={tabs()} value={tab()} onChange={chosen.set} />
          </View>
        </If>
        <If when={tab() === "transcript"}>
          <Transcript note={props.note} live={live()} />
        </If>
        <If when={tab() === "notes"}>
          <Writing note={props.note} />
        </If>
        <If when={tab() === "agent"}>
          <AgentPanel note={props.note} />
        </If>
        <If when={tab() !== "agent"}>
          <RecordBar noteId={props.note.id} resumes={props.note.segments.length > 0} />
        </If>
      </View>
      <If when={roomy() && settings().showAgent}>
        <View class="w-[360px] border-l border-border bg-sidebar">
          <TitleBar class="h-12">
            <View class="flex-1 flex-row items-center justify-between pl-5 pr-3">
              <Text role="header" class="text-sm font-semibold text-foreground">Agent</Text>
              <IconButton icon="panelRight" label="Hide agent" onPress={() => change({ showAgent: false })} />
            </View>
          </TitleBar>
          <AgentPanel note={props.note} />
        </View>
      </If>
    </View>
  );
}

/** The column the note is read in. */
const COLUMN = "w-full max-w-[720px] self-center px-6";

function Heading(props: { note: Note; live: boolean }) {
  const meta = () => {
    const n = props.note;
    const date = new Date(n.created).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    return [date, n.seconds ? clock(n.seconds) : "", n.language ? languageName(n.language) : ""].filter(Boolean).join("  ·  ");
  };
  return (
    <View class={`${COLUMN} gap-1 pb-4 pt-5`}>
      <Input
        value={props.note.title}
        onChange={({ value }) => updateNote(props.note.id, { title: value })}
        placeholder={titleOf({ ...props.note, title: "" })}
        accessibilityLabel="Title"
        class="text-2xl font-semibold tracking-tight text-foreground placeholder:text-muted-foreground"
      />
      <Text class="text-[13px] tabular-nums text-muted-foreground">{meta()}</Text>
    </View>
  );
}

function Writing(props: { note: Note }) {
  return (
    <View class={`${COLUMN} min-h-0 flex-1 pb-4`}>
      <Input
        multiline
        value={props.note.body}
        onChange={({ value }) => updateNote(props.note.id, { body: value })}
        placeholder="Write what matters to you. Your agent reads it too."
        accessibilityLabel="My notes"
        class="flex-1 text-[15px] leading-7 text-foreground placeholder:text-muted-foreground"
      />
    </View>
  );
}

interface Line {
  id: string;
  /** Its place among the note's segments. */
  index: number;
  segment: Segment;
  open: boolean;
  /** Who speaks, when that changes. */
  speaker: string | null;
}

function Transcript(props: { note: Note; live: boolean }) {
  const lines = computed<Line[]>(() => {
    const settled = [...props.note.segments, ...(props.live ? settledSegments() : [])];
    const open = props.live ? openSegments() : [];
    const all = [...settled, ...open];
    const named = hasOthers(all);
    return all.map((segment, i) => ({
      id: `${i < settled.length ? "s" : "o"}${i}`,
      index: i,
      segment,
      open: i >= settled.length,
      speaker: named && all[i - 1]?.mine !== segment.mine ? (segment.mine ? "Me" : "Others") : null,
    }));
  });
  const edit = (index: number, text: string) =>
    updateNote(props.note.id, (n) => ({ segments: n.segments.map((s, i) => (i === index ? { ...s, text } : s)) }));
  // A line the user cleared goes once they leave it, or the transcript.
  const tidy = (id = props.note.id) => {
    if (noteById(id)?.segments.some((s) => !s.text.trim())) {
      updateNote(id, (n) => ({ segments: n.segments.filter((s) => s.text.trim()) }));
    }
  };
  const shown = computed(() => props.note.id);
  effect(() => {
    const id = shown();
    return () => untracked(() => tidy(id));
  });
  const heard = (s: Segment) => playingNote() === props.note.id && position() >= s.start && position() < s.end;
  return (
    <If when={lines().length} else={<Silent live={props.live} />}>
      <List
        each={lines()}
        keyExtractor={(line) => line.id}
        estimatedItemSize={72}
        class="flex-1"
        contentClass="pb-8"
        maintainVisibleContentPosition={props.live ? { autoscrollToBottomThreshold: 80, animated: true } : {}}
      >
        {(line) => (
          <View class={`${COLUMN} gap-1 py-2`}>
            <If when={line().speaker}>
              <Text class={`pl-14 pt-2 text-[13px] font-semibold ${line().segment.mine ? "text-foreground" : "text-muted-foreground"}`}>
                {line().speaker}
              </Text>
            </If>
            <View class="flex-row">
              <Base
                onPress={() => void playFrom(props.note.id, line().segment.start)}
                disabled={props.live}
                accessibilityLabel={`Play from ${clock(line().segment.start)}`}
                class="mr-2 w-12 self-start rounded-sm pt-1 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Text class={`text-xs tabular-nums hover:text-foreground ${heard(line().segment) ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
                  {clock(line().segment.start)}
                </Text>
              </Base>
              <If
                when={props.live}
                else={
                  <Input
                    multiline
                    scrollbar={false}
                    submitBehavior="blurAndSubmit"
                    value={line().segment.text}
                    onChange={({ value }) => edit(line().index, value)}
                    onBlur={() => tidy()}
                    accessibilityLabel={`Said at ${clock(line().segment.start)}`}
                    class="min-w-0 flex-1 text-[15px] leading-6 text-foreground"
                  />
                }
              >
                <Text class={`min-w-0 flex-1 select-text text-[15px] leading-6 ${line().open ? "text-muted-foreground" : "text-foreground"}`}>
                  {line().segment.text}
                </Text>
              </If>
            </View>
          </View>
        )}
      </List>
    </If>
  );
}

function Silent(props: { live: boolean }) {
  return (
    <View class={`${COLUMN} flex-1`}>
      <Text class="max-w-md text-[15px] leading-6 text-muted-foreground">
        {props.live
          ? phase() === "finishing"
            ? "Finishing the text…"
            : fileName()
              ? "Reading the file. The text appears here as it is recognized."
              : "Listening. What is said appears here as you go."
          : "Nothing recorded yet. Press Record and talk, or choose “Mic + computer audio” to get both sides of a call. You can also drop an audio or video file here. Everything is recognized on this computer."}
      </Text>
    </View>
  );
}

const FORMATS = { md: "Markdown", pdf: "PDF" };

async function exportNote(note: Note, format: keyof typeof FORMATS) {
  const chosen = await FileDialog.saveFile({
    title: `Export as ${FORMATS[format]}`,
    fileName: `${titleOf(note).replace(/[/\\:*?"<>|…]+/g, " ").trim()}.${format}`,
    filters: [{ name: FORMATS[format], extensions: [format] }],
  });
  if (!chosen) return;
  if (format === "md") await writeFile(chosen, markdown(note));
  else await Notes.writePdf(chosen, titleOf(note), markdown(note), note.language);
}

function NoteMenu(props: { note: Note }) {
  const copied = flash();
  const copy = (text: string) => Insert.copy(text).then(copied.show, notify);
  return (
    <View class="flex-row items-center">
      <IconButton
        icon={copied.on() ? "check" : "copy"}
        label={copied.on() ? "Copied" : "Copy transcript"}
        disabled={!props.note.segments.length}
        onPress={() => copy(transcriptText(props.note))}
      />
      <Menu
        trigger={
          <View accessibilityLabel="More" class="size-8 items-center justify-center rounded-(--radius) hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring">
            <Icon name="ellipsis" class="tint-muted-foreground" />
          </View>
        }
      >
        <MenuItem icon="copy" label="Copy as Markdown" onSelect={() => copy(markdown(props.note))} />
        <MenuItem icon="fileDown" label="Export as Markdown…" onSelect={() => void exportNote(props.note, "md").catch(notify)} />
        <MenuItem icon="fileText" label="Export as PDF…" onSelect={() => void exportNote(props.note, "pdf").catch(notify)} />
        <MenuItem
          icon="trash"
          danger
          label="Delete note"
          onSelect={() =>
            recordingNote() === props.note.id
              ? notify(fileName() ? "Cancel the transcription before deleting its note." : "Stop the recording before deleting its note.")
              : confirm({
                  title: "Delete this note?",
                  message: `“${titleOf(props.note)}” with its transcript and answers will be gone for good.`,
                  action: "Delete note",
                  onConfirm: () => removeNote(props.note.id),
                })
          }
        />
      </Menu>
    </View>
  );
}
