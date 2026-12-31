import { computed, effect, keymap, List, locale, platform, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Button as Base, TitleBar } from "nsh/base";
import type { Note } from "dictation";
import { clock, notes, select, selected, createNote, titleOf, untitled } from "../store/notes";
import { change, settings } from "../store/settings";
import { chooseFiles, fileName, recordingNote, videos } from "../store/recorder";
import { Button, IconButton } from "../ui/button";
import { SearchField } from "../ui/fields";
import { Icon } from "../ui/icon";
import { focus, focusable } from "../ui/keys";
import { Menu, MenuItem, notify } from "../ui/overlays";
import { askingLink } from "./LinkDialog";
import { DonateCard } from "./Donate";
import { RecordBar } from "./RecordBar";
import { inSettings, openSettings, wide } from "./route";

type Row = { kind: "day"; id: string; label: string } | { kind: "note"; id: string; note: Note };

const DAY = 86_400_000;

function dayLabel(time: number) {
  const start = new Date().setHours(0, 0, 0, 0);
  if (time >= start) return t("list.today");
  if (time >= start - DAY) return t("list.yesterday");
  if (time >= start - 6 * DAY) return new Date(time).toLocaleDateString(locale(), { weekday: "long" });
  const month = new Date(time).toLocaleDateString(locale(), { month: "long", year: "numeric" });
  return month.charAt(0).toUpperCase() + month.slice(1);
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
        <View class="flex-1 flex-row items-center pl-4 pr-2">
          {/* On a Mac the window's buttons leave no room for it. */}
          <If when={props.fill || platform.os !== "macos"}>
            <Text role="header" class="text-sm font-semibold text-sidebar-foreground">TinyScribe</Text>
          </If>
          <View class="ml-auto flex-row">
            <IconButton icon="settings" label={t("settings")} keys="settings" onPress={() => openSettings()} />
            <If when={videos()} else={<IconButton icon="fileUp" label={t("list.transcribe_file")} keys="files" onPress={() => void chooseFiles().catch(notify)} />}>
              <Menu
                trigger={
                  <View accessibilityLabel={t("list.transcribe")} class="size-8 items-center justify-center rounded-(--radius) hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring">
                    <Icon name="fileUp" class="tint-muted-foreground" />
                  </View>
                }
              >
                <MenuItem icon="fileUp" label={t("list.file")} onSelect={() => void chooseFiles().catch(notify)} />
                <MenuItem icon="play" label={t("list.link")} onSelect={() => askingLink.set(true)} />
              </Menu>
            </If>
            <IconButton icon="plus" label={t("keys.newNote")} keys="newNote" onPress={() => open(createNote(untitled()).id)} />
            <If when={!props.fill}>
              <IconButton icon="panelLeft" label={t("list.hide")} keys="list" onPress={() => change({ showList: false })} />
            </If>
          </View>
        </View>
      </TitleBar>
      <View class="px-3 pb-2">
        <SearchField value={query()} onChange={query.set} label={t("keys.search")} onFocus={searching.set} onRef={(input) => focusable("search", () => input.focus())} />
      </View>
      <If
        when={rows().length}
        else={
          <View class="flex-1 gap-3 px-4 pt-6">
            <Text class="text-[13px] leading-5 text-muted-foreground">
              {query() ? t("list.no_match") : t("list.empty")}
            </Text>
            <If when={query()}>
              <Button label={t("list.clear")} onPress={() => query.set("")} class="self-start" />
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
      <DonateCard />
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
      <IconButton icon="panelLeft" label={t("list.show")} keys="list" onPress={() => change({ showList: true })} />
    </If>
  );
}

function NoteRow(props: { note: () => Note }) {
  const current = () => selected()?.id === props.note().id;
  const recording = () => recordingNote() === props.note().id;
  const meta = () => {
    const n = props.note();
    const time = new Date(n.created).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });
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
          {recording() ? (fileName() ? t("list.transcribing") : t("list.recording")) : meta()}
        </Text>
      </View>
    </Base>
  );
}
