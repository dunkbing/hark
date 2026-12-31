// The app's shell: starts the stores, the window and the tray.
import { cleanup, computed, effect, keymap, mount, platform, signal, Text, View } from "nsh";
import { Application, currentWindow, Menu, Tray, Window, windowState } from "nsh/desktop";
import { Install, Notes, type Note } from "dictation";
import tray from "./icons/tray.svg";
import trayRecording from "./icons/tray-recording.svg";
import { findAgents } from "./src/store/agents";
import { loadModels, ready } from "./src/store/languages";
import { createNote, flushNotes, loadNotes, notes, select, selected, UNTITLED } from "./src/store/notes";
import { busy, chooseFiles, discard, dropFiles, fileName, findVideos, loadRecorder, record, stop, toggle, videos } from "./src/store/recorder";
import { change, loadSettings, settings } from "./src/store/settings";
import { followShortcut } from "./src/store/shortcut";
import { checkForUpdate, followUpdates } from "./src/store/updates";
import { followAccent } from "./src/ui/accent";
import { focus, type KeyName, KEYS } from "./src/ui/keys";
import { Confirm, Notice, notify } from "./src/ui/overlays";
import { askingLink, LinkDialog } from "./src/views/LinkDialog";
import { inPalette, Palette } from "./src/views/Palette";
import { playHere, switchSource } from "./src/views/NoteEditor";
import { askToRemove, copyNote, NoteView } from "./src/views/NoteView";
import { inSettings, openSettings, part, roomy, wide } from "./src/views/route";
import { SettingsView } from "./src/views/SettingsView";
import { open, Sidebar, step } from "./src/views/Sidebar";
import { NothingOpen, Welcome } from "./src/views/Welcome";

const loaded = signal(false);
/** Leaves the welcome once: removing the last language later does not bring it back. */
const welcomed = signal(false);

async function start() {
  await Notes.carryOver().catch(notify);
  await loadSettings();
  await Promise.all([loadModels(), loadRecorder(), loadNotes()]);
  welcomed.set(ready().length > 0 || notes().length > 0);
  loaded.set(true);
  followShortcut();
  followUpdates();
  // An update of the app brings the command up to date.
  if (settings().command) void Install.command(true).catch(() => undefined);
  await Promise.all([findAgents(), findVideos()]);
}

/** `TinyScribe --toggle` and `TinyScribe --cancel`, for a desktop's own shortcuts. */
function command(args: readonly string[]) {
  if (args.includes("--toggle")) toggle(true);
  else if (args.includes("--cancel")) discard();
  else return false;
  return true;
}

function App() {
  const win = currentWindow();
  win.on("closePress", () => win.hide());
  cleanup(Application.on("secondInstance", ({ args }) => void (command(args) || win.focus())));

  const newNote = () => ready().length && open(createNote(UNTITLED).id);
  const startOrStop = () => toggle(false);
  const chooseSome = () => void chooseFiles().then(() => win.focus(), notify);
  const recording = () => busy() && !fileName();
  const withNote = (act: (note: Note) => void) => () => {
    const note = selected();
    if (note) act(note);
  };
  const does: Record<KeyName, () => void> = {
    palette: () => inPalette.set(!inPalette()),
    newNote,
    // As the button under the note does.
    record: () => (busy() || !selected() ? startOrStop() : void record({ noteId: selected()!.id })),
    play: withNote((n) => n.seconds && playHere(n.id)),
    files: chooseSome,
    link: () => videos() && askingLink.set(true),
    search: () => {
      if (wide()) change({ showList: true });
      else select(null);
      focus("search");
    },
    next: () => step(1),
    previous: () => step(-1),
    ask: withNote(() => {
      if (roomy()) change({ agentPanel: true });
      else part.set("agent");
      focus("ask");
    }),
    source: switchSource,
    copy: withNote((n) => void copyNote(n).then(() => notify("The note is on the clipboard."), notify)),
    remove: withNote(askToRemove),
    list: () => change({ showList: !settings().showList }),
    agent: () => change({ agentPanel: !settings().agentPanel }),
    settings: () => (inSettings() ? inSettings.set(false) : openSettings()),
  };
  for (const name of Object.keys(KEYS) as KeyName[]) {
    // Settings cover the rest, which would change unseen.
    const act = () => {
      if (name !== "settings" && inSettings()) return;
      if (name !== "palette") inPalette.set(false);
      does[name]();
    };
    keymap.bind(KEYS[name].keys, act, { when: name === "remove" ? "notEditing" : "always", repeat: name === "next" || name === "previous" });
  }

  if (platform.os === "macos") {
    // The Dock icon brings back the window its close button hid.
    cleanup(Application.on("reopen", () => win.focus()));
    effect(() => {
      Menu.setApplicationMenu([
        {
          label: "TinyScribe",
          submenu: [
            { role: "about" },
            { label: "Check for Updates…", onSelect: () => void checkForUpdate() },
            { type: "separator" },
            { label: "Settings…", shortcut: "mod+,", onSelect: () => (openSettings(), win.focus()) },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "showAll" },
            { type: "separator" },
            { role: "quit" },
          ],
        },
        {
          label: "File",
          submenu: [
            { label: "New Note", shortcut: KEYS.newNote.keys, disabled: !ready().length, onSelect: () => (newNote(), win.focus()) },
            { label: recording() ? "Stop Recording" : "Record", shortcut: KEYS.record.keys, onSelect: does.record },
            { label: "Transcribe Files…", shortcut: KEYS.files.keys, onSelect: chooseSome },
            ...(videos() ? [{ label: "Transcribe YouTube Link…", shortcut: KEYS.link.keys, onSelect: () => (does.link(), win.focus()) }] : []),
            { type: "separator" },
            { label: "Copy Note", shortcut: KEYS.copy.keys, disabled: !selected(), onSelect: does.copy },
            // Without its shortcut, which a menu would take from text fields.
            { label: "Delete Note…", disabled: !selected(), onSelect: does.remove },
          ],
        },
        {
          label: "View",
          submenu: [
            { label: "Go to Note or Command…", shortcut: KEYS.palette.keys, onSelect: does.palette },
            { label: "Search Notes", shortcut: KEYS.search.keys, onSelect: does.search },
            { label: "Next Note", shortcut: KEYS.next.keys, onSelect: does.next },
            { label: "Previous Note", shortcut: KEYS.previous.keys, onSelect: does.previous },
            { type: "separator" },
            { label: "Ask Your Agent", shortcut: KEYS.ask.keys, disabled: !selected(), onSelect: does.ask },
            { label: settings().source ? "Edit as Formatted Text" : "Edit as Markdown", shortcut: KEYS.source.keys, onSelect: does.source },
            { label: settings().showList ? "Hide Sidebar" : "Show Sidebar", shortcut: KEYS.list.keys, onSelect: does.list },
            { label: settings().agentPanel ? "Hide Agent" : "Show Agent", shortcut: KEYS.agent.keys, onSelect: does.agent },
            { type: "separator" },
            { role: "toggleFullScreen" },
          ],
        },
      ]);
    });
  }

  // A running recording is settled before the app quits, and notes are written.
  // A file is dropped instead: it can be transcribed again.
  const quitting = signal(false);
  const quit = () => {
    (fileName() ? discard : stop)();
    quitting.set(true);
    // One that cannot end, as while macOS asks for a permission, must not hold it.
    setTimeout(() => Application.quit(), 10_000);
  };
  cleanup(Application.on("quitRequest", quit));
  effect(() => {
    if (quitting() && !busy()) Application.quit();
  });
  cleanup(Application.on("quit", async () => void (await flushNotes())));

  effect(() => {
    Tray.set({
      icon: recording() ? trayRecording : tray,
      tooltip: recording() ? "TinyScribe is recording" : "TinyScribe",
      onClick: () => win.focus(),
      menu: [
        { label: recording() ? "Stop Recording" : "Record", onSelect: startOrStop },
        { label: "Open TinyScribe", onSelect: () => win.focus() },
        { type: "separator" },
        { label: "Quit", onSelect: quit },
      ],
    });
  });
  cleanup(() => Tray.set(null));

  effect(() => {
    // A dropped file or a recording from the shortcut also ends the welcome.
    if (notes().length) welcomed.set(true);
  });

  const page = computed(() => {
    if (!loaded()) return "loading";
    if (!welcomed()) return "welcome";
    return selected() ? "note" : "none";
  });
  const list = () => page() !== "loading" && page() !== "welcome" && (wide() ? settings().showList : page() === "none");
  return (
    <View class="flex-1 flex-row bg-background" onFileDrop={({ uris }) => void dropFiles(uris).catch(notify)}>
      <If when={list()}>
        <Sidebar fill={!wide()} />
      </If>
      <If when={page() === "welcome"}>
        <Welcome onDone={() => welcomed.set(true)} />
      </If>
      <If when={page() === "note" ? selected() : null}>{(note) => <NoteView note={note()} />}</If>
      <If when={page() === "none" && wide()}>
        <NothingOpen />
      </If>
      <If when={!inSettings()}>
        <Notice />
      </If>
      <SettingsView />
      <LinkDialog />
      <Palette run={(name) => does[name]()} />
      <Confirm />
      <If when={edgeless()}>
        <View class="absolute inset-x-0 top-0 h-px bg-window-edge" style={{ pointerEvents: "none" }} />
      </If>
    </View>
  );
}

/**
 * Windows 11 draws the frame's top edge above the content. Windows 10 leaves it
 * out where the title bar is hidden, and the content starts at the very top.
 */
const edgeless = computed(() => {
  const s = platform.os === "windows" ? windowState() : null;
  return s?.mode === "normal" && s.contentBounds.origin.y <= s.bounds.origin.y;
});

followAccent();
start().catch(notify);

mount(() => (
  <Window id="main" titleBar={{ style: "hidden", ...(platform.os === "macos" ? { height: 48, controlsOffset: { x: 18, y: 17 } } : {}) }}>
    {App}
  </Window>
));
