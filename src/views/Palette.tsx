import { keymap, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Command, type CommandItem, Dialog } from "nsh/base";
import { isEmpty, notes, selected, titleOf } from "../store/notes";
import { videos } from "../store/recorder";
import { Icon } from "../ui/icon";
import { focus, KEYS, type KeyName, keyTitle } from "../ui/keys";
import { open } from "./Sidebar";

/** The palette is open. */
export const inPalette = signal(false);

const NOTE = "note:";
const NEEDS_NOTE: KeyName[] = ["play", "ask", "source", "copy", "remove"];

/** Goes to another note by its title, or does what a shortcut does. */
export function Palette(props: { run: (name: KeyName) => void }) {
  const items = (): CommandItem[] => [
    ...notes()
      .filter((n) => n.id !== selected()?.id && !isEmpty(n))
      .map((n) => ({ id: NOTE + n.id, label: titleOf(n), group: t("palette.notes") })),
    ...(Object.keys(KEYS) as KeyName[])
      .filter((name) => name !== "palette" && (name !== "link" || videos()) && (selected() || !NEEDS_NOTE.includes(name)))
      .map((name) => ({ id: name, label: keyTitle(name), group: t("palette.commands"), shortcut: KEYS[name].keys })),
  ];
  const choose = (id: string) => {
    inPalette.set(false);
    if (!id.startsWith(NOTE)) return props.run(id as KeyName);
    open(id.slice(NOTE.length));
    focus("note");
  };
  return (
    <Dialog
      open={inPalette()}
      onOpenChange={({ open }) => inPalette.set(open)}
      animation="fade"
      accessibilityLabel={t("keys.palette")}
      backdropClass="bg-scrim"
      class="mx-auto mt-24 w-[520px] max-w-[90%] overflow-hidden rounded-(--radius-panel) border border-border bg-popover shadow-lg"
    >
      <Command
        autoFocus
        items={items()}
        placeholder={t("keys.palette")}
        accessibilityLabel={t("palette.label")}
        separator={false}
        searchPrefix={<Icon name="search" class="tint-muted-foreground" />}
        searchBarClass="h-12 flex-row items-center gap-2.5 border-b border-border px-4"
        searchClass="min-w-0 flex-1 text-[15px] text-popover-foreground placeholder:text-muted-foreground"
        listClass="max-h-80 p-1.5"
        groupClass="px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground"
        itemClass="h-9 flex-row items-center justify-between gap-4 rounded-md px-2.5 focus:bg-accent"
        renderItem={(item) => (
          <View class="min-w-0 flex-1 flex-row items-center justify-between gap-4">
            <Text class="min-w-0 flex-1 text-[13px] text-popover-foreground" style={{ numberOfLines: 1 }}>{item.label}</Text>
            <If when={item.shortcut}>{(keys) => <Text class="text-xs text-muted-foreground">{keymap.label(keys())}</Text>}</If>
          </View>
        )}
        empty={<Text class="px-4 py-5 text-[13px] text-muted-foreground">{t("palette.empty")}</Text>}
        onSelect={({ id }) => choose(id)}
        onCancel={() => inPalette.set(false)}
      />
    </Dialog>
  );
}
