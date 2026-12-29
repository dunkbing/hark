import { computed, effect, keymap, List, signal, Text, View } from "nsh";
import { Button as Base, TitleBar } from "nsh/base";
import type { Note } from "dictation";
import { clock, notes, select, selected, createNote, titleOf } from "../store/notes";
import { change, settings } from "../store/settings";
import { access, daysLeft } from "../store/license";
import { chooseFiles, fileName, recordingNote, videos } from "../store/recorder";
import { Button, IconButton } from "../ui/button";
import { SearchField } from "../ui/fields";
import { Icon } from "../ui/icon";
import { focus, focusable } from "../ui/keys";
import { Menu, MenuItem, notify } from "../ui/overlays";
import { askingLink } from "./LinkDialog";
import { days } from "./LicenseSettings";
import { RecordBar } from "./RecordBar";
import { inSettings, openSettings, wide } from "./route";

type Row = { kind: "day"; id: string; label: string } | { kind: "note"; id: string; note: Note };

const DAY = 86_400_000;

function dayLabel(time: number) {
  const start = new Date().setHours(0, 0, 0, 0);
  if (time >= start) return "Today";
  if (time >= start - DAY) return "Yesterday";
  if (time >= start - 6 * DAY) return new Date(time).toLocaleDateString(undefined, { weekday: "long" });
  return new Date(time).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

const query = signal("");

const rows = computed<Row[]>(() => {
  const words = query().toLowerCase().split(/\s+/).filter(Boolean);
  const out: Row[] = [];
  let day = "";
  for (const note of notes()) {
    if (words.length) {
      const text = [note.title, note.body, ...note.replies.map((r) => r.text)]
        .join("\n")
        .toLowerCase();
      if (!words.every((w) => text.includes(w))) continue;
    }
    const label = dayLabel(note.created);
    if (label !== day) out.push({ kind: "day", id: `day:${label}`, label });
    day = label;
    out.push({ kind: "note", id: note.id, note });
  }
  return out;
});

export function open(id: string) {
  inSettings.set(false);
  select(id);
}

/** Opens the note `by` places after this one in the list, as it is searched. */
export function step(by: number) {
  const listed = rows().flatMap((row) => (row.kind === "note" ? [row.id] : []));
  const at = listed.indexOf(selected()?.id ?? "");
  const id = at < 0 ? listed[by > 0 ? 0 : listed.length - 1] : listed[at + by];
  if (id) open(id);
}

export function Sidebar(props: { fill?: boolean }) {
  const searching = signal(false);
  effect(() => {
    if (!searching()) return;
    const move = keymap.bind({ down: () => step(1), up: () => step(-1) }, { when: "always", repeat: true });
    const leave = keymap.bind({ enter: () => (selected() ? focus("note") : step(1)), escape: () => (query() ? query.set("") : focus("note")) }, { when: "always" });
    return () => (move(), leave());
  });
  return (
    <View class={`bg-sidebar ${props.fill ? "flex-1" : "w-72 border-r border-sidebar-border"}`}>
      <TitleBar class="h-12">
        <View class="flex-1 flex-row items-center justify-between pl-4 pr-2">
          <Text role="header" class="text-sm font-semibold text-sidebar-foreground">Hark</Text>
          <View class="flex-row">
            <IconButton icon="settings" label="Settings" keys="settings" onPress={() => openSettings()} />
            <If when={videos()} else={<IconButton icon="fileUp" label="Transcribe a file" keys="files" onPress={() => void chooseFiles().catch(notify)} />}>
              <Menu
                trigger={
                  <View accessibilityLabel="Transcribe" class="size-8 items-center justify-center rounded-(--radius) hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring">
                    <Icon name="fileUp" class="tint-muted-foreground" />
                  </View>
                }
              >
                <MenuItem icon="fileUp" label="Audio or video file…" onSelect={() => void chooseFiles().catch(notify)} />
                <MenuItem icon="play" label="YouTube link…" onSelect={() => askingLink.set(true)} />
              </Menu>
            </If>
            <IconButton icon="plus" label="New note" keys="newNote" onPress={() => open(createNote().id)} />
            <If when={!props.fill}>
              <IconButton icon="panelLeft" label="Hide sidebar" keys="list" onPress={() => change({ showList: false })} />
            </If>
          </View>
        </View>
      </TitleBar>
      <View class="px-3 pb-2">
        <SearchField value={query()} onChange={query.set} label="Search notes" onFocus={searching.set} onRef={(input) => focusable("search", () => input.focus())} />
      </View>
      <If
        when={rows().length}
        else={
          <View class="flex-1 gap-3 px-4 pt-6">
            <Text class="text-[13px] leading-5 text-muted-foreground">
              {query() ? "No note has these words." : "Your notes will be listed here."}
            </Text>
            <If when={query()}>
              <Button label="Clear search" onPress={() => query.set("")} class="self-start" />
            </If>
          </View>
        }
      >
        <List each={rows()} keyExtractor={(row) => row.id} estimatedItemSize={56} class="flex-1" contentClass="px-2 pb-4">
          {(row) => {
            const kind = computed(() => row().kind);
            return (
              <View>
                {kind() === "day" ? (
                  <Text class="px-2 pb-1 pt-4 text-xs font-medium text-muted-foreground">
                    {(row() as Row & { kind: "day" }).label}
                  </Text>
                ) : (
                  <NoteRow note={() => (row() as Row & { kind: "note" }).note} />
                )}
              </View>
            );
          }}
        </List>
      </If>
      <If when={access() === "trial" || access() === "ended"}>
        <View class="border-t border-sidebar-border p-2">
          <Button
            variant="ghost"
            label={access() === "ended" ? "Trial over. Get a license" : `${days(daysLeft())} left to try Hark`}
            onPress={() => openSettings("license")}
          />
        </View>
      </If>
      <If when={props.fill}>
        <RecordBar />
      </If>
    </View>
  );
}

/** Brings back a hidden list, from the title bar beside it. */
export function ShowList() {
  return (
    <If when={wide() && !settings().showList}>
      <IconButton icon="panelLeft" label="Show sidebar" keys="list" onPress={() => change({ showList: true })} />
    </If>
  );
}

function NoteRow(props: { note: () => Note }) {
  const current = () => selected()?.id === props.note().id;
  const recording = () => recordingNote() === props.note().id;
  const meta = () => {
    const n = props.note();
    const time = new Date(n.created).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    return n.seconds ? `${time} · ${clock(n.seconds)}` : time;
  };
  return (
    <Base
      onPress={() => open(props.note().id)}
      accessibilityState={{ selected: current() }}
      class="gap-0.5 rounded-(--radius) px-2 py-2 transition-colors duration-150 hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
      classList={{ "bg-accent": current() }}
    >
      <Text class="text-[13px] font-medium text-sidebar-foreground" style={{ numberOfLines: 1 }}>{titleOf(props.note())}</Text>
      <View class="flex-row items-center gap-1.5">
        <If when={recording()}>
          <View class={`size-2 rounded-full ${fileName() ? "bg-primary" : "bg-record"}`} />
        </If>
        <Text class={`text-xs tabular-nums ${recording() && !fileName() ? "text-record" : "text-muted-foreground"}`}>
          {recording() ? (fileName() ? "Transcribing" : "Recording") : meta()}
        </Text>
      </View>
    </Base>
  );
}
