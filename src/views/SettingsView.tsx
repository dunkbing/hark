import { keymap, openUrl, platform, resource, Scroll, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Dialog, ShortcutInput } from "nsh/base";
import { Application } from "nsh/desktop";
import { Recorder } from "dictation";
import { agent, agents, findAgents, setCommand } from "../store/agents";
import { videos } from "../store/recorder";
import { change, settings, type Settings } from "../store/settings";
import { allowed, askToAllow, shortcutMode } from "../store/shortcut";
import { checkForUpdate, fromStore, version } from "../store/updates";
import { Button, IconButton } from "../ui/button";
import { Select, SettingRow, Switch, TextArea, TextField } from "../ui/fields";
import { type KeyName, KEYS, keyTitle } from "../ui/keys";
import { Notice, notify } from "../ui/overlays";
import { Segmented } from "../ui/segmented";
import { DonateButtons } from "./Donate";
import { Languages } from "./Languages";
import { inSettings, settingsTab } from "./route";

const MAC = platform.os === "macos";

const shortcutHelp = () => {
  const mode = shortcutMode();
  if (mode === "hold") return t("set.quick_hold");
  if (mode !== "taken") return t("set.quick_off");
  return t(MAC ? "set.taken_macos" : platform.os === "windows" ? "set.taken_windows" : "set.taken_linux");
};

const TABS = ["general", "languages", "shortcuts", "about"] as const;

/** Each by its own name, so that it is found from any of them. */
const APP_LANGUAGES = [
  { value: "en", title: "English" },
  { value: "vi", title: "Tiếng Việt" },
  { value: "ja", title: "日本語" },
];

export function SettingsView() {
  return (
    <Dialog
      open={inSettings()}
      onOpenChange={({ open }) => inSettings.set(open)}
      animation="fade"
      autoFocus={false}
      accessibilityLabel={t("settings")}
      backdropClass="bg-scrim"
      class="m-auto h-[520px] max-h-[90%] w-[560px] max-w-[94%] overflow-hidden rounded-(--radius-panel) border border-border bg-background shadow-lg"
    >
      <View class="h-14 flex-row items-center justify-between pl-4 pr-3">
        <View>
          <Segmented options={TABS.map((value) => ({ value, label: t(`set.${value}`) }))} value={settingsTab()} onChange={settingsTab.set} />
        </View>
        <IconButton icon="x" label={t("set.close")} onPress={() => inSettings.set(false)} />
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
    { value: "", title: t("set.system_default") },
    ...(devices() ?? []).map((d) => ({ value: d.id, title: d.name })),
  ];
  return (
    <View>
      <SettingRow title={t("set.app_language")}>
        <Select
          label={t("set.app_language")}
          items={[{ value: "", title: t("set.system_language") }, ...APP_LANGUAGES]}
          value={settings().appLanguage}
          onChange={(value) => change({ appLanguage: value as Settings["appLanguage"] })}
          class="w-56"
        />
      </SettingRow>
      <SettingRow title={t("microphone")} help={devices() && !devices()?.length ? t("set.no_microphone") : undefined}>
        <Select
          label={t("microphone")}
          items={items()}
          value={items().some((i) => i.value === settings().microphone) ? settings().microphone : ""}
          onChange={(microphone) => change({ microphone })}
          class="w-56"
        />
      </SettingRow>
      <AgentSettings />
      <SettingRow title={t("set.keep_sound")} help={t("set.keep_sound_help")}>
        <Switch label={t("set.keep_sound")} checked={settings().keepSound} onChange={(keepSound) => change({ keepSound })} />
      </SettingRow>
      <If when={!fromStore}>
        <SettingRow title={t("set.login")}>
          <Switch label={t("set.login")} checked={login()} onChange={(on) => void Application.setLaunchAtLogin(on).catch(notify).then(read)} />
        </SettingRow>
      </If>
      <SettingRow title={t("set.vim")} help={t("set.vim_help")}>
        <Switch label={t("set.vim")} checked={settings().vim} onChange={(vim) => change({ vim })} />
      </SettingRow>
      <SettingRow wide title={t("set.terms")} help={t("set.terms_help")}>
        <TextArea label={t("set.terms")} placeholder={"Kubernetes\nAnaïs Moreau"} value={settings().vocabulary} onChange={(value) => change({ vocabulary: value })} class="h-16" />
      </SettingRow>
    </View>
  );
}

function AgentSettings() {
  const own = () => settings().agent === "custom";
  const items = () => [...agents().filter((a) => a.id !== "custom").map((a) => ({ value: a.id, title: a.name })), { value: "custom", title: t("set.my_command") }];
  return (
    <View>
      <SettingRow title={t("agent")} help={agent() || own() ? undefined : t("set.agent_help")}>
        <View class="flex-row gap-2">
          <If when={!agent()}>
            <Button label={t("set.look_again")} onPress={() => void findAgents()} />
          </If>
          <Select label={t("agent")} items={items()} value={own() ? "custom" : (agent()?.id ?? "")} onChange={(id) => change({ agent: id })} class={agent() ? "w-56" : "w-36"} />
        </View>
      </SettingRow>
      <If when={own()}>
        <SettingRow wide title={t("set.my_command")} help={t("set.my_command_help")}>
          <TextField mono label={t("set.my_command")} placeholder="ollama run llama3.2" value={settings().agentCommand} onChange={(agentCommand) => change({ agentCommand })} />
        </SettingRow>
      </If>
      <SettingRow title={t("set.command")} help={t("set.command_help")}>
        <Switch label={t("set.command")} checked={settings().command} onChange={(on) => void setCommand(on).catch(notify)} />
      </SettingRow>
    </View>
  );
}

function Keys(props: { label: string; value: string; onChange: (keys: string) => void }) {
  return (
    <ShortcutInput
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      placeholder={t("set.press_keys")}
      accessibilityLabel={props.label}
      class="h-8 min-w-40 items-center justify-center rounded-(--radius) border border-input px-3 text-[13px] text-foreground focus:border-ring focus:ring-2 focus:ring-ring data-empty:text-muted-foreground"
    />
  );
}

function Shortcuts() {
  return (
    <View>
      <SettingRow title={t("set.quick")} help={shortcutHelp()}>
        <Keys label={t("set.quick_label")} value={settings().shortcut} onChange={(shortcut) => change({ shortcut })} />
      </SettingRow>
      <SettingRow title={t("set.when_stops")}>
        <Select
          label={t("set.when_stops_label")}
          items={[
            { value: "paste", title: t("set.paste") },
            // Terminals on macOS paste as every other app does.
            ...(MAC ? [] : [{ value: "pasteShift", title: t("set.paste_shift") }]),
            { value: "off", title: t("set.only_note") },
          ]}
          value={settings().insert}
          onChange={(insert) => change({ insert: insert as "off" | "paste" | "pasteShift" })}
          class="w-56"
        />
      </SettingRow>
      <SettingRow title={t("set.again")} help={t("set.again_help")}>
        <Keys label={t("set.again_label")} value={settings().again} onChange={(again) => change({ again })} />
      </SettingRow>
      <If when={!allowed()}>
        <SettingRow title={t("set.allow_title")} help={t("set.allow_help")}>
          <Button label={t("set.allow")} onPress={() => void askToAllow().catch(notify)} />
        </SettingRow>
      </If>
      <View class="mt-3 border-t border-border pt-3">
        <Each of={(Object.keys(KEYS) as KeyName[]).filter((name) => name !== "link" || videos())}>
          {(name) => (
            <View class="flex-row items-center justify-between gap-4 py-1">
              <Text class="text-[13px] text-foreground">{keyTitle(name())}</Text>
              <Text class="text-[13px] text-muted-foreground">{keymap.label(KEYS[name()].keys)}</Text>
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
          <Button variant="ghost" label={t("set.source")} onPress={go("https://github.com/dunkbing/tinyscribe")} />
          <If when={!fromStore}>
            <Button label={t("set.updates")} onPress={() => void checkForUpdate()} />
          </If>
        </View>
      </SettingRow>
      <SettingRow wide title={t("set.free")} help={t("set.free_help")}>
        <DonateButtons />
      </SettingRow>
    </View>
  );
}
