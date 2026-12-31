import { keymap, openUrl, platform, resource, Scroll, signal, Text, View } from "nsh";
import { Dialog, ShortcutInput } from "nsh/base";
import { Application } from "nsh/desktop";
import { Recorder } from "dictation";
import { agent, agents, findAgents, setCommand } from "../store/agents";
import { videos } from "../store/recorder";
import { change, settings } from "../store/settings";
import { allowed, askToAllow, shortcutMode } from "../store/shortcut";
import { checkForUpdate, fromStore, version } from "../store/updates";
import { Button, IconButton } from "../ui/button";
import { Select, SettingRow, Switch, TextArea, TextField } from "../ui/fields";
import { KEYS } from "../ui/keys";
import { Notice, notify } from "../ui/overlays";
import { Segmented } from "../ui/segmented";
import { DonateButtons } from "./Donate";
import { Languages } from "./Languages";
import { inSettings, settingsTab } from "./route";

const MAC = platform.os === "macos";

const SHORTCUT_HELP = {
  off: "Records from any app.",
  hold: "Press it, or hold it while you talk. Esc throws it away.",
  press: "Records from any app.",
  taken: MAC ? "macOS did not give TinyScribe this shortcut. Try another." : platform.os === "windows" ? "Windows did not give TinyScribe this shortcut. Try another." : "The desktop did not give TinyScribe this shortcut. Try another, or bind “TinyScribe --toggle” in its keyboard settings.",
};

const TABS = [
  { value: "general" as const, label: "General" },
  { value: "languages" as const, label: "Languages" },
  { value: "shortcuts" as const, label: "Shortcuts" },
  { value: "about" as const, label: "About" },
];

export function SettingsView() {
  return (
    <Dialog
      open={inSettings()}
      onOpenChange={({ open }) => inSettings.set(open)}
      animation="fade"
      autoFocus={false}
      accessibilityLabel="Settings"
      backdropClass="bg-scrim"
      class="m-auto h-[520px] max-h-[90%] w-[560px] max-w-[94%] overflow-hidden rounded-(--radius-panel) border border-border bg-background shadow-lg"
    >
      <View class="h-14 flex-row items-center justify-between pl-4 pr-3">
        <View>
          <Segmented options={TABS} value={settingsTab()} onChange={settingsTab.set} />
        </View>
        <IconButton icon="x" label="Close settings" onPress={() => inSettings.set(false)} />
      </View>
      <Scroll class="min-h-0 flex-1" contentClass="px-6 pb-6 pt-1">
        <If when={settingsTab() === "general"}>
          <General />
        </If>
        <If when={settingsTab() === "languages"}>
          <Languages />
        </If>
        <If when={settingsTab() === "shortcuts"}>
          <Shortcuts />
        </If>
        <If when={settingsTab() === "about"}>
          <About />
        </If>
      </Scroll>
      <Notice />
    </Dialog>
  );
}

function General() {
  const devices = resource(() => Recorder.microphones());
  const login = signal(false);
  const read = () => Application.launchAtLogin().then(login.set, () => undefined);
  void read();
  const items = () => [
    { value: "", title: "System default" },
    ...(devices() ?? []).map((d) => ({ value: d.id, title: d.name })),
  ];
  return (
    <View>
      <SettingRow title="Microphone" help={devices() && !devices()?.length ? "None is connected." : undefined}>
        <Select
          label="Microphone"
          items={items()}
          value={items().some((i) => i.value === settings().microphone) ? settings().microphone : ""}
          onChange={(microphone) => change({ microphone })}
          class="w-56"
        />
      </SettingRow>
      <AgentSettings />
      <SettingRow title="Keep the sound" help="To play notes back. About 115 MB an hour.">
        <Switch label="Keep the sound" checked={settings().keepSound} onChange={(keepSound) => change({ keepSound })} />
      </SettingRow>
      <If when={!fromStore}>
        <SettingRow title="Open at login">
          <Switch label="Open at login" checked={login()} onChange={(on) => void Application.setLaunchAtLogin(on).catch(notify).then(read)} />
        </SettingRow>
      </If>
      <SettingRow title="Vim mode" help="Move and edit in notes with Vim's keys.">
        <Switch label="Vim mode" checked={settings().vim} onChange={(vim) => change({ vim })} />
      </SettingRow>
      <SettingRow wide title="Names and terms" help="One per line, so TinyScribe spells them right. To replace what it hears: my email = me@example.com">
        <TextArea label="Names and terms" placeholder={"Kubernetes\nAnaïs Moreau"} value={settings().vocabulary} onChange={(value) => change({ vocabulary: value })} class="h-16" />
      </SettingRow>
    </View>
  );
}

function AgentSettings() {
  const own = () => settings().agent === "custom";
  const items = () => [...agents().filter((a) => a.id !== "custom").map((a) => ({ value: a.id, title: a.name })), { value: "custom", title: "My command" }];
  return (
    <View>
      <SettingRow title="Agent" help={agent() || own() ? undefined : "Install Claude Code, Codex or Gemini CLI, or use your own command."}>
        <View class="flex-row gap-2">
          <If when={!agent()}>
            <Button label="Look again" onPress={() => void findAgents()} />
          </If>
          <Select label="Agent" items={items()} value={own() ? "custom" : (agent()?.id ?? "")} onChange={(id) => change({ agent: id })} class={agent() ? "w-56" : "w-36"} />
        </View>
      </SettingRow>
      <If when={own()}>
        <SettingRow wide title="My command" help="Reads the request on standard input and prints the answer.">
          <TextField mono label="My command" placeholder="ollama run llama3.2" value={settings().agentCommand} onChange={(agentCommand) => change({ agentCommand })} />
        </SettingRow>
      </If>
      <SettingRow title="Let agents use TinyScribe" help="Adds the tinyscribe command, so an agent in your terminal can hear recordings you send it, and read your notes.">
        <Switch label="Let agents use TinyScribe" checked={settings().command} onChange={(on) => void setCommand(on).catch(notify)} />
      </SettingRow>
    </View>
  );
}

function Keys(props: { label: string; value: string; onChange: (keys: string) => void }) {
  return (
    <ShortcutInput
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      placeholder="Press keys"
      accessibilityLabel={props.label}
      class="h-8 min-w-40 items-center justify-center rounded-(--radius) border border-input px-3 text-[13px] text-foreground focus:border-ring focus:ring-2 focus:ring-ring data-empty:text-muted-foreground"
    />
  );
}

function Shortcuts() {
  return (
    <View>
      <SettingRow title="Quick capture" help={SHORTCUT_HELP[shortcutMode()]}>
        <Keys label="Quick capture shortcut" value={settings().shortcut} onChange={(shortcut) => change({ shortcut })} />
      </SettingRow>
      <SettingRow title="When it stops">
        <Select
          label="What a quick capture does"
          items={[
            { value: "paste", title: "Paste where I am" },
            // Terminals on macOS paste as every other app does.
            ...(MAC ? [] : [{ value: "pasteShift", title: "Paste with Ctrl+Shift+V" }]),
            { value: "off", title: "Only keep the note" },
          ]}
          value={settings().insert}
          onChange={(insert) => change({ insert: insert as "off" | "paste" | "pasteShift" })}
          class="w-56"
        />
      </SettingRow>
      <SettingRow title="Paste again" help="The last quick capture, in any app.">
        <Keys label="Paste again shortcut" value={settings().again} onChange={(again) => change({ again })} />
      </SettingRow>
      <If when={!allowed()}>
        <SettingRow title="Pasting and holding" help="macOS asks you to allow both, under Accessibility.">
          <Button label="Allow…" onPress={() => void askToAllow().catch(notify)} />
        </SettingRow>
      </If>
      <View class="mt-3 border-t border-border pt-3">
        <Each of={Object.values(KEYS).filter((k) => k !== KEYS.link || videos())}>
          {(k) => (
            <View class="flex-row items-center justify-between gap-4 py-1">
              <Text class="text-[13px] text-foreground">{k().title}</Text>
              <Text class="text-[13px] text-muted-foreground">{keymap.label(k().keys)}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

function About() {
  const go = (url: string) => () => void openUrl(url).catch(notify);
  return (
    <View>
      <SettingRow title={`TinyScribe ${version()}`}>
        <View class="flex-row gap-2">
          <Button variant="ghost" label="Source" onPress={go("https://github.com/dunkbing/tinyscribe")} />
          <If when={!fromStore}>
            <Button label="Check for updates" onPress={() => void checkForUpdate()} />
          </If>
        </View>
      </SettingRow>
      <SettingRow wide title="TinyScribe is free" help="If it helps you, a donation helps keep it going.">
        <DonateButtons />
      </SettingRow>
    </View>
  );
}
