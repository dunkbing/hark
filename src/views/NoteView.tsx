import { computed, List, Text, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { writeFile } from "fs/promises";
import { Insert, Notes, type Note } from "dictation";
import { languageName } from "../store/languages";
import { clock, markdown, removeNote, select, titleOf, UNTITLED, updateNote } from "../store/notes";
import { fileName, openSegments, phase, recordingNote, settledSegments } from "../store/recorder";
import { change, settings } from "../store/settings";
import { IconButton } from "../ui/button";
import { flash } from "../ui/fields";
import { Icon } from "../ui/icon";
import { focus } from "../ui/keys";
import { confirm, Menu, MenuItem, notify } from "../ui/overlays";
import { Segmented } from "../ui/segmented";
import { AgentPanel } from "./AgentPanel";
import { NoteEditor, switchSource } from "./NoteEditor";
import { RecordBar } from "./RecordBar";
import { part, roomy, wide } from "./route";
import { ShowList } from "./Sidebar";

export function NoteView(props: { note: Note }) {
  const live = () => recordingNote() === props.note.id;
  const tab = () => (roomy() ? "note" : part());
  const TABS = [
    { value: "note" as const, label: "Note" },
    { value: "agent" as const, label: "Agent" },
  ];
  return (
    <View class="min-w-0 flex-1 flex-row bg-background">
      <View class="min-w-0 flex-1">
        <TitleBar class="h-12">
          {/* Its buttons leave the note its caret. */}
          <View focusable={false} class="flex-1 flex-row items-center justify-between gap-2 px-3">
            <View class="flex-row items-center gap-1">
              <ShowList />
              <If when={!wide()}>
                <IconButton icon="arrowLeft" label="All notes" onPress={() => select(null)} />
              </If>
              <If when={wide() && !roomy()}>
                <Segmented options={TABS} value={tab()} onChange={part.set} />
              </If>
            </View>
            <View class="flex-row items-center">
              <NoteMenu note={props.note} />
              <If when={roomy() && !settings().agentPanel}>
                <IconButton icon="panelRight" label="Show agent" keys="agent" onPress={() => change({ agentPanel: true })} />
              </If>
            </View>
          </View>
        </TitleBar>
        <Heading note={props.note} live={live()} />
        <If when={!wide()}>
          <View class="flex-row px-5 pb-3">
            <Segmented options={TABS} value={tab()} onChange={part.set} />
          </View>
        </If>
        <If when={tab() === "note"} else={<AgentPanel note={props.note} />}>
          <NoteEditor note={props.note} />
          <If when={live()}>
            <View class="min-h-0 border-t border-border pt-3" style={{ flexGrow: 2, flexShrink: 1, flexBasis: 0 }}>
              <Live />
            </View>
          </If>
          <RecordBar noteId={props.note.id} resumes={props.note.seconds > 0} />
        </If>
      </View>
      <If when={roomy() && settings().agentPanel}>
        <View class="w-[360px] border-l border-border bg-sidebar">
          <TitleBar class="h-12">
            <View class="flex-1 flex-row items-center justify-between pl-5 pr-3">
              <Text role="header" class="text-sm font-semibold text-foreground">Agent</Text>
              <IconButton icon="panelRight" label="Hide agent" keys="agent" onPress={() => change({ agentPanel: false })} />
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
        selectTextOnFocus={props.note.title === UNTITLED}
        onSubmit={() => focus("note")}
        accessibilityLabel="Title"
        class="text-2xl font-semibold tracking-tight text-foreground placeholder:text-muted-foreground"
      />
      <Text class="text-[13px] tabular-nums text-muted-foreground">{meta()}</Text>
    </View>
  );
}

/** What is being said, until it goes into the note. */
function Live() {
  const lines = computed(() => {
    const settled = settledSegments();
    const all = [...settled, ...openSegments()];
    const named = all.some((s) => !s.mine);
    return all.map((segment, i) => ({
      id: `${i < settled.length ? "s" : "o"}${i}`,
      segment,
      open: i >= settled.length,
      speaker: named && all[i - 1]?.mine !== segment.mine ? (segment.mine ? "Me" : "Others") : null,
    }));
  });
  return (
    <If when={lines().length} else={<Silent />}>
      <List
        each={lines()}
        keyExtractor={(line) => line.id}
        estimatedItemSize={48}
        class="flex-1"
        contentClass="pb-8"
        maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 80, animated: true }}
      >
        {(line) => (
          <View class={`${COLUMN} gap-1 py-1`}>
            <If when={line().speaker}>
              <Text class="pl-14 pt-2 text-[13px] font-semibold text-foreground">{line().speaker}</Text>
            </If>
            <View class="flex-row">
              <Text class="mr-2 w-12 pt-1 text-xs tabular-nums text-muted-foreground">{clock(line().segment.start)}</Text>
              <Text class={`min-w-0 flex-1 select-text text-[15px] leading-6 ${line().open ? "text-muted-foreground" : "text-foreground"}`}>
                {line().segment.text}
              </Text>
            </View>
          </View>
        )}
      </List>
    </If>
  );
}

function Silent() {
  return (
    <View class={`${COLUMN} flex-1`}>
      <Text class="max-w-md text-[15px] leading-6 text-muted-foreground">
        {phase() === "finishing"
          ? "Finishing the text…"
          : fileName()
            ? "Reading the file. The text appears here as it is recognized."
            : "Listening. What is said appears here as you go."}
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

export const copyNote = (note: Note) => Insert.copy(markdown(note));

export function askToRemove(note: Note) {
  if (recordingNote() === note.id) {
    return notify(fileName() ? "Cancel the transcription before deleting its note." : "Stop the recording before deleting its note.");
  }
  confirm({
    title: "Delete this note?",
    message: `“${titleOf(note)}” with its sound and answers will be gone for good.`,
    action: "Delete note",
    onConfirm: () => removeNote(note.id),
  });
}

function NoteMenu(props: { note: Note }) {
  const copied = flash();
  const copy = () => copyNote(props.note).then(copied.show, notify);
  return (
    <View class="flex-row items-center">
      <IconButton
        icon={settings().source ? "text" : "hash"}
        label={settings().source ? "Edit as formatted text" : "Edit as Markdown"}
        keys="source"
        onPress={switchSource}
      />
      <IconButton
        icon={copied.on() ? "check" : "copy"}
        label={copied.on() ? "Copied" : "Copy"}
        keys="copy"
        disabled={!props.note.body.trim()}
        onPress={copy}
      />
      <Menu
        trigger={
          <View accessibilityLabel="More" class="size-8 items-center justify-center rounded-(--radius) hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring">
            <Icon name="ellipsis" class="tint-muted-foreground" />
          </View>
        }
      >
        <MenuItem icon="fileDown" label="Export as Markdown…" onSelect={() => void exportNote(props.note, "md").catch(notify)} />
        <MenuItem icon="fileText" label="Export as PDF…" onSelect={() => void exportNote(props.note, "pdf").catch(notify)} />
        <MenuItem
          icon="trash"
          danger
          label="Delete note"
          onSelect={() => askToRemove(props.note)}
        />
      </Menu>
    </View>
  );
}
