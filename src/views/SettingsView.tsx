import type { JSX } from "nsh";
import { keymap, openUrl, platform, resource, Scroll, signal, Text, View } from "nsh";
import { Dialog, ShortcutInput } from "nsh/base";
import { Application } from "nsh/desktop";
import { Recorder } from "dictation";
import { agent, agents, findAgents } from "../store/agents";
import { change, settings } from "../store/settings";
import { allowed, askToAllow, shortcutMode } from "../store/shortcut";
import { checkForUpdate, UPDATES, version } from "../store/updates";
import { Button, IconButton } from "../ui/button";
import { Select, SettingRow, Switch, TextArea, TextField } from "../ui/fields";
import { KEYS } from "../ui/keys";
import { Notice, notify } from "../ui/overlays";
import { Languages } from "./Languages";
import { licenseHelp, LicenseSettings } from "./LicenseSettings";
import { inSettings } from "./route";

const MAC = platform.os === "macos";
const SITE = "https://hark.dunkbing.dev";

const SHORTCUT_HELP = {
  off: "Starts and stops a recording from any app.",
  hold: "Press to start and again to stop, or hold it while you talk.",
  press: "Press to start and again to stop.",
  taken: MAC
    ? "macOS did not give Hark this shortcut. Try another."
    : "The desktop did not give Hark this shortcut. Try another, or bind the command “Hark --toggle” in your desktop's keyboard settings.",
};

export function SettingsView() {
  return (
    <Dialog
      open={inSettings()}
      onOpenChange={({ open }) => inSettings.set(open)}
      animation="fade"
      autoFocus={false}
      accessibilityLabel="Settings"
      backdropClass="bg-scrim"
      class="m-auto h-[640px] max-h-[90%] w-[680px] max-w-[94%] overflow-hidden rounded-(--radius-panel) border border-border bg-background shadow-lg"
    >
      <View class="h-12 flex-row items-center justify-between border-b border-border pl-6 pr-2">
        <Text role="header" class="text-sm font-semibold text-foreground">Settings</Text>
        <IconButton icon="x" label="Close settings" onPress={() => inSettings.set(false)} />
      </View>
      <Scroll class="min-h-0 flex-1" contentClass="gap-10 px-6 pb-10 pt-6">
        <Section title="License" help={licenseHelp()}>
          <LicenseSettings />
        </Section>
        <Section title="Languages" help="Pick the ones you speak. With several, Hark can tell which one it hears.">
          <Languages />
        </Section>
        <Section title="Recording">
          <Recording />
        </Section>
        <Section title="Quick capture" help="Talk from any app without opening Hark. Every capture is kept as a note.">
          <QuickCapture />
        </Section>
        <Section title="Agent" help="Hark runs the agent you already use, with your own sign-in. A note leaves this computer only when you ask your agent to work on it.">
          <AgentSettings />
        </Section>
        <Section title="Writing">
          <SettingRow title="Vim keys" help="When you edit a note as Markdown, with the # button above it.">
            <Switch label="Vim keys" checked={settings().vim} onChange={(vim) => change({ vim })} />
          </SettingRow>
        </Section>
        <Section title="Keyboard">
          <Each of={Object.values(KEYS)}>
            {(k) => (
              <View class="flex-row items-center justify-between gap-4 py-1">
                <Text class="text-[13px] text-foreground">{k().title}</Text>
                <Text class="text-[13px] text-muted-foreground">{keymap.label(k().keys)}</Text>
              </View>
            )}
          </Each>
        </Section>
        <Section title="About">
          <SettingRow title={`Hark ${version()}`} help={UPDATES ? "Hark looks for a new version when it opens and once a day." : "New versions are on the website."}>
            <If when={UPDATES} else={<Button label="Website" onPress={() => void openUrl(SITE).catch(notify)} />}>
              <Button label="Check for updates" onPress={() => void checkForUpdate()} />
            </If>
          </SettingRow>
          <SettingRow title="Open source" help="The work of others that Hark is made with, and its licenses.">
            <Button label="Show" onPress={() => void openUrl(`${SITE}/licenses.txt`).catch(notify)} />
          </SettingRow>
        </Section>
      </Scroll>
      <Notice />
    </Dialog>
  );
}

function Section(props: { title: string; help?: string; children?: JSX.Element }) {
  return (
    <View class="gap-3">
      <View class="gap-1">
        <Text role="header" class="text-lg font-semibold text-foreground">{props.title}</Text>
        <If when={props.help}>
          <Text class="text-[13px] leading-5 text-muted-foreground">{props.help}</Text>
        </If>
      </View>
      <View>{props.children}</View>
    </View>
  );
}

function Recording() {
  const devices = resource(() => Recorder.microphones());
  const hears = resource(() => Recorder.canHearComputer());
  const items = () => [
    { value: "", title: "System default" },
    ...(devices() ?? []).map((d) => ({ value: d.id, title: d.name })),
  ];
  return (
    <View>
      <SettingRow title="Microphone" help={devices() && !devices()?.length ? "No microphone is connected." : undefined}>
        <Select
          label="Microphone"
          items={items()}
          value={items().some((i) => i.value === settings().microphone) ? settings().microphone : ""}
          onChange={(microphone) => change({ microphone })}
          class="w-56"
        />
      </SettingRow>
      <SettingRow
        title="Computer audio"
        help={hears() === false ? "Needs PipeWire or PulseAudio, which was not found here." : `Also transcribe what the computer plays: the other people in a call. Tell them you are recording.${MAC ? " If they are missing from the transcript, allow Hark in System Settings, Privacy & Security, Screen & System Audio Recording." : ""}`}
      >
        <Switch label="Computer audio" checked={settings().computer} disabled={hears() === false} onChange={(computer) => change({ computer })} />
      </SettingRow>
      <SettingRow title="Keep the sound" help="Lets you play a note from the line the cursor is in. An hour takes about 115 MB; it is deleted with the note.">
        <Switch label="Keep the sound" checked={settings().keepSound} onChange={(keepSound) => change({ keepSound })} />
      </SettingRow>
      <SettingRow wide title="Names and terms" help="One per line. Hark listens for them, so it spells them right.">
        <TextArea label="Names and terms" placeholder={"Kubernetes\nAnaïs Moreau"} value={settings().vocabulary} onChange={(value) => change({ vocabulary: value })} class="h-24" />
      </SettingRow>
    </View>
  );
}

function QuickCapture() {
  const login = signal(false);
  const read = () => Application.launchAtLogin().then(login.set, () => undefined);
  void read();
  return (
    <View>
      <SettingRow title="Shortcut" help={SHORTCUT_HELP[shortcutMode()]}>
        <ShortcutInput
          value={settings().shortcut}
          onChange={({ value }) => change({ shortcut: value })}
          placeholder="Press keys"
          accessibilityLabel="Quick capture shortcut"
          class="h-8 min-w-40 items-center justify-center rounded-(--radius) border border-input px-3 text-[13px] text-foreground focus:border-ring focus:ring-2 focus:ring-ring data-empty:text-muted-foreground"
        />
      </SettingRow>
      <SettingRow title="When it stops" help="Pasting goes through the clipboard and puts back the text that was on it.">
        <Select
          label="When it stops"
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
      <If when={!allowed()}>
        <SettingRow title="Pasting and holding" help="macOS asks you to allow both, under Accessibility. Without it, the text waits on the clipboard.">
          <Button label="Allow…" onPress={() => void askToAllow().catch(notify)} />
        </SettingRow>
      </If>
      <SettingRow title="Open at login" help={`Hark waits in the ${MAC ? "menu bar" : "tray"}, ready for the shortcut.`}>
        <Switch label="Open at login" checked={login()} onChange={(on) => void Application.setLaunchAtLogin(on).catch(notify).then(read)} />
      </SettingRow>
    </View>
  );
}

function AgentSettings() {
  const names = () => agents().map((a) => ({ value: a.id, title: a.name }));
  return (
    <View>
      <SettingRow title="Agent" help={agent() ? undefined : "None found. Install Claude Code, Codex or Gemini CLI, sign in once in a terminal, then look again."}>
        <If when={agent()} else={<Button label="Look again" onPress={() => void findAgents()} />}>
          <Select label="Agent" items={names()} value={agent()?.id ?? ""} onChange={(id) => change({ agent: id })} class="w-56" />
        </If>
      </SettingRow>
      <SettingRow wide title="My command" help="Any shell command that reads the request on standard input and prints the answer. A local model works too, and keeps everything here.">
        <TextField mono label="My command" placeholder="ollama run llama3.2" value={settings().agentCommand} onChange={(agentCommand) => change({ agentCommand })} />
      </SettingRow>
    </View>
  );
}
