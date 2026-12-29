// The app's shell: starts the stores, the window and the tray.
import { cleanup, computed, effect, keymap, mount, platform, signal, Text, View } from "nsh";
import { Application, currentWindow, Menu, Tray, Window } from "nsh/desktop";
import tray from "./icons/tray.svg";
import trayRecording from "./icons/tray-recording.svg";
import { findAgents } from "./src/store/agents";
import { loadModels, ready } from "./src/store/languages";
import { loadLicense } from "./src/store/license";
import { createNote, flushNotes, loadNotes, notes, selected } from "./src/store/notes";
import { busy, chooseFiles, discard, dropFiles, fileName, loadRecorder, stop, toggle } from "./src/store/recorder";
import { change, loadSettings, settings } from "./src/store/settings";
import { followShortcut } from "./src/store/shortcut";
import { followUpdates } from "./src/store/updates";
import { followAccent } from "./src/ui/accent";
import { Confirm, Notice, notify } from "./src/ui/overlays";
import { NoteView } from "./src/views/NoteView";
import { inSettings, wide } from "./src/views/route";
import { SettingsView } from "./src/views/SettingsView";
import { open, Sidebar } from "./src/views/Sidebar";
import { NothingOpen, Welcome } from "./src/views/Welcome";

const loaded = signal(false);
/** Leaves the welcome once: removing the last language later does not bring it back. */
const welcomed = signal(false);

async function start() {
  await loadSettings();
  await Promise.all([loadModels(), loadRecorder(), loadNotes(), loadLicense()]);
  welcomed.set(ready().length > 0 || notes().length > 0);
  loaded.set(true);
  followShortcut();
  followUpdates();
  await findAgents();
}

/** `Hark --toggle` and `Hark --cancel`, for a desktop's own shortcuts. */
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

  const newNote = () => ready().length && open(createNote().id);
  const startOrStop = () => toggle(false);
  const chooseSome = () => void chooseFiles().then(() => win.focus(), notify);
  const recording = () => busy() && !fileName();
  keymap.bind({
    "mod+n": newNote,
    "mod+r": startOrStop,
    "mod+o": chooseSome,
    "mod+,": () => inSettings.set(!inSettings()),
  });

  if (platform.os === "macos") {
    // The Dock icon brings back the window its close button hid.
    cleanup(Application.on("reopen", () => win.focus()));
    effect(() => {
      Menu.setApplicationMenu([
        {
          label: "Hark",
          submenu: [
            { role: "about" },
            { type: "separator" },
            { label: "Settings…", shortcut: "mod+,", onSelect: () => (inSettings.set(true), win.focus()) },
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
            { label: "New Note", shortcut: "mod+n", disabled: !ready().length, onSelect: () => (newNote(), win.focus()) },
            { label: recording() ? "Stop Recording" : "Record", shortcut: "mod+r", onSelect: startOrStop },
            { label: "Transcribe Files…", shortcut: "mod+o", onSelect: chooseSome },
          ],
        },
        {
          label: "View",
          submenu: [
            { label: settings().showList ? "Hide Sidebar" : "Show Sidebar", shortcut: "ctrl+cmd+s", onSelect: () => change({ showList: !settings().showList }) },
            { label: settings().showAgent ? "Hide Agent" : "Show Agent", shortcut: "alt+cmd+i", onSelect: () => change({ showAgent: !settings().showAgent }) },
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
      tooltip: recording() ? "Hark is recording" : "Hark",
      onClick: () => win.focus(),
      menu: [
        { label: recording() ? "Stop Recording" : "Record", onSelect: startOrStop },
        { label: "Open Hark", onSelect: () => win.focus() },
        { type: "separator" },
        { label: "Quit", onSelect: quit },
      ],
    });
  });
  cleanup(() => Tray.set(null));

  effect(() => {
    if (ready().length) welcomed.set(true);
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
        <Welcome />
      </If>
      <If when={page() === "note" ? selected() : null}>{(note) => <NoteView note={note()} />}</If>
      <If when={page() === "none" && wide()}>
        <NothingOpen />
      </If>
      <If when={!inSettings()}>
        <Notice />
      </If>
      <SettingsView />
      <Confirm />
    </View>
  );
}

followAccent();
start().catch(notify);

mount(() => (
  <Window id="main" titleBar={{ style: "hidden", ...(platform.os === "macos" ? { height: 48, controlsOffset: { x: 18, y: 17 } } : {}) }}>
    {App}
  </Window>
));
