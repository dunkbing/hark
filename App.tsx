// The app's shell: starts the stores, the window and the tray.
import { cleanup, computed, effect, keymap, mount, signal, Text, View } from "nsh";
import { Application, currentWindow, Tray, Window } from "nsh/desktop";
import tray from "./icons/tray.svg";
import trayRecording from "./icons/tray-recording.svg";
import { findAgents } from "./src/store/agents";
import { loadModels, ready } from "./src/store/languages";
import { createNote, flushNotes, loadNotes, notes, selected } from "./src/store/notes";
import { busy, discard, loadRecorder, record, stop, toggle } from "./src/store/recorder";
import { loadSettings, settings } from "./src/store/settings";
import { followShortcut } from "./src/store/shortcut";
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
  await Promise.all([loadModels(), loadRecorder(), loadNotes()]);
  welcomed.set(ready().length > 0 || notes().length > 0);
  loaded.set(true);
  followShortcut();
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

  keymap.bind({
    "mod+n": () => ready().length && open(createNote().id),
    "mod+r": () => (busy() ? stop() : void record()),
    "mod+,": () => inSettings.set(!inSettings()),
  });

  effect(() => {
    Tray.set({
      icon: busy() ? trayRecording : tray,
      tooltip: busy() ? "Hark is recording" : "Hark",
      onClick: () => win.focus(),
      menu: [
        { label: busy() ? "Stop Recording" : "Record", onSelect: () => (busy() ? stop() : void record()) },
        { label: "Open Hark", onSelect: () => win.focus() },
        { type: "separator" },
        { label: "Quit", onSelect: () => void flushNotes().then(() => Application.quit()) },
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
    if (inSettings()) return "settings";
    return selected() ? "note" : "none";
  });
  const list = () => page() !== "loading" && page() !== "welcome" && (wide() || page() === "none");
  return (
    <View class="flex-1 flex-row bg-background">
      <If when={list()}>
        <Sidebar fill={!wide()} />
      </If>
      <If when={page() === "welcome"}>
        <Welcome />
      </If>
      <If when={page() === "settings"}>
        <SettingsView />
      </If>
      <If when={page() === "note" ? selected() : null}>{(note) => <NoteView note={note()} />}</If>
      <If when={page() === "none" && wide()}>
        <NothingOpen />
      </If>
      <Notice />
      <Confirm />
    </View>
  );
}

start().catch(notify);

mount(() => (
  <Window id="main" titleBar={{ style: "hidden" }}>
    {App}
  </Window>
));
