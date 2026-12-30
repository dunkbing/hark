// Vim's keys, for both editors of a note: which keys it takes, and when.
import { Clipboard, computed, effect, keymap, signal, Text } from "nsh";
import { windowState } from "nsh/desktop";
import { settings } from "../store/settings";
import { notify } from "../ui/overlays";
import { fromClipboard, type Mode, pastes, start, toClipboard, type Vim } from "../ui/vim";

// shortcut: the shifted characters of a US keyboard; ask the layout once `keymap` tells it.
const PLAIN = "0123456789`-=[]\\;',./";
const SHIFTED = ")!@#$%^&*(~_+{}|:\"<>?";
const LETTERS = "abcdefghijklmnopqrstuvwxyz";
/** The keys Vim takes, as `keymap` writes them, with the character each types. */
const KEYS: [string, string][] = [
  ["escape", "escape"],
  ["ctrl+[", "escape"],
  ["ctrl+r", "ctrl+r"],
  ["space", " "],
  ["shift+space", " "],
  // Vim moves with these, and takes the others so that nothing is typed.
  ["enter", "j"],
  ["backspace", "h"],
  ["tab", "tab"],
  ["delete", "x"],
  ...[...LETTERS, ...PLAIN].map((k): [string, string] => [k, k]),
  ...[...LETTERS].map((k): [string, string] => [`shift+${k}`, k.toUpperCase()]),
  ...[...PLAIN].map((k, i): [string, string] => [`shift+${k}`, SHIFTED[i] ?? k]),
];

const NAMES: Record<Mode, string> = { normal: "NORMAL", insert: "INSERT", visual: "VISUAL", line: "VISUAL LINE" };

/** `act` does what a key asks; `settle` puts the caret on a character, as an editor gets the keys. */
export function vimKeys(act: (key: string) => void, settle: () => void) {
  const state = signal(start());
  const focused = signal(false);
  const active = computed(() => focused() && windowState()?.focused !== false);

  // Keys pressed while the clipboard is read wait for it.
  let waiting: string[] | null = null;
  const key = (name: string) => {
    if (waiting) return void waiting.push(name);
    if (!pastes(state(), name)) return act(name);
    waiting = [];
    void Clipboard.readText().catch(() => "").then((held) => {
      state.set({ ...state(), register: fromClipboard(state().register, held) });
      act(name);
      const next = waiting ?? [];
      waiting = null;
      next.forEach(key);
    });
  };
  // As Vim with `clipboard=unnamedplus`: what is deleted goes there too.
  const yanked = (register: Vim["register"]) => {
    if (register.text) void Clipboard.writeText(toClipboard(register)).catch(notify);
  };

  // Bound again only when this changes: a key pressed meanwhile would be missed.
  const typing = computed(() => state().mode === "insert");
  effect(() => {
    if (!settings().vim || !focused()) return;
    settle();
    const off = KEYS.filter(([, k]) => !typing() || k === "escape").map(([stroke, k]) =>
      keymap.bind(stroke, () => key(k), { when: "always", overFocused: true, repeat: true }),
    );
    return () => off.forEach((f) => f());
  });

  const Line = (props: { class?: string }) => (
    <If when={settings().vim}>
      <Text class={`px-1 py-1 text-xs font-medium text-muted-foreground ${props.class ?? ""}`}>{NAMES[state().mode]}</Text>
    </If>
  );
  return { state, active, focused, yanked, Line };
}
