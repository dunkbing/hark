// A note's Markdown, edited as formatted text or as it is written.
import { Clipboard, computed, effect, keymap, signal, Text, untracked, View } from "nsh";
import { Button as Base, command, createRichEditor, Editor, type EditorRef, RichEditor, type RichEditorRef, setTextSelection, StarterKit, TableKit } from "nsh/base";
import { windowState } from "nsh/desktop";
import type { Note } from "dictation";
import { isEmpty, noteById, timeBefore, updateNote } from "../store/notes";
import { playFrom, playingNote, playOrPause } from "../store/player";
import { change, settings } from "../store/settings";
import { Icon, type IconName } from "../ui/icon";
import { focus, focusable } from "../ui/keys";
import { notify } from "../ui/overlays";
import { fromClipboard, type Mode, onLine, pastes, press, selected, start, toClipboard } from "../ui/vim";

/** The time of the transcript's line the caret is in, to play from. */
let atCaret: () => number = () => 0;
/** Plays a note from the line the caret is in, or pauses it. */
export const playHere = (id: string) => (playingNote() === id ? playOrPause() : void playFrom(id, atCaret()));

/** The note's text has the keyboard. */
let editing = false;
/** Between formatted text and Markdown; who was writing goes on in the other. */
export function switchSource() {
  const was = editing;
  change({ source: !settings().source });
  if (was) focus("note");
}

const PLACEHOLDER = "Write, or press Record. What is said is written here too.";

export function NoteEditor(props: { note: Note }) {
  // An editor belongs to one note: its history must not cross to the next.
  const key = computed(() => `${props.note.id} ${settings().source}`);
  return (
    <Each of={[key()]} key={(k) => k}>
      {() => (untracked(() => settings().source) ? <Source id={untracked(() => props.note.id)} /> : <Rich id={untracked(() => props.note.id)} />)}
    </Each>
  );
}

const bodyOf = (id: string) => noteById(id)?.body ?? "";
/** A new note is there to be written in. */
const isNew = (id: string) => untracked(() => !!noteById(id) && isEmpty(noteById(id)!));

/** The editor escapes the brackets of a time, which needs none. */
const plain = (markdown: string) => markdown.replace(/\\\[(\d+(?::\d\d)+)\\\]/g, "[$1]").trimEnd();

const FORMATS: { icon: IconName; label: string; run: string }[] = [
  { icon: "bold", label: "Bold", run: "toggleBold" },
  { icon: "italic", label: "Italic", run: "toggleItalic" },
  { icon: "heading", label: "Heading", run: "toggleHeading" },
  { icon: "list", label: "List", run: "toggleBulletList" },
];

function Rich(props: { id: string }) {
  const id = props.id;
  let last = bodyOf(id);
  const editor = createRichEditor({ content: last, format: "markdown", extensions: [StarterKit, TableKit] });
  let view: RichEditorRef | undefined;
  focusable("note", () => editor.focus());
  atCaret = () => timeBefore(editor.textBetween(0, (editor.resolve(editor.selection.head ?? 0) as { end: number }).end, "\n"));

  const changed = () => {
    const now = plain(editor.getMarkdown());
    if (now === last) return;
    last = now;
    updateNote(id, { body: now });
  };
  // What a recording adds, while the user may be typing.
  const follow = (body: string) => {
    if (body === last || editor.composing) return;
    const typed = plain(editor.getMarkdown());
    const next = body.startsWith(last) ? typed + body.slice(last.length) : body;
    const { anchor, head } = editor.selection;
    last = next;
    editor.setContent(next, "markdown");
    editor.run(setTextSelection(anchor ?? 0, head));
    if (next !== body) updateNote(id, { body: next });
    // Shows what was said, once it is laid out; this stops at the end by itself.
    if (typed) setTimeout(() => view?.setScrollOffset({ x: 0, y: 1e6 }), 100);
  };
  effect(() => {
    const body = bodyOf(id);
    // Not in the effect: it writes what it reads.
    queueMicrotask(() => follow(body));
  });

  const picked = signal(false);
  return (
    <RichEditor
      ref={(r) => (view = r)}
      editor={editor}
      autoFocus={isNew(id)}
      onChange={changed}
      onFocus={() => (editing = true)}
      onBlur={() => (editing = false)}
      onCompositionChange={({ composing }) => composing || (changed(), follow(bodyOf(id)))}
      onSelectionChange={() => picked.set(editor.selection.type === "text" && editor.selection.anchor !== editor.selection.head)}
      placeholder={PLACEHOLDER}
      accessibilityLabel="Note"
      autoCapitalize="sentences"
      autoCorrect
      class="min-h-0 flex-1"
      classes={{
        content: "w-full max-w-[720px] gap-2 self-center px-6 pb-8",
        placeholder: "text-muted-foreground",
        bulletMarker: "text-muted-foreground",
        orderedMarker: "text-muted-foreground",
        // The editor draws none of these by itself.
        taskCheckbox: "mt-1 size-4 rounded border border-muted-foreground checked:border-primary checked:bg-primary",
        taskCheckmark: "text-[11px] text-primary-foreground",
        nodes: {
          paragraph: "text-[15px] leading-6 text-foreground",
          heading: "pt-3 text-lg font-semibold text-foreground",
          "heading[level=1]": "text-xl",
          bulletList: "gap-1.5 pl-6",
          orderedList: "gap-1.5 pl-6",
          taskList: "gap-1.5",
          taskItem: "gap-2.5",
          blockquote: "border-l-2 border-border pl-3",
          codeBlock: "rounded-(--radius) bg-muted px-3 py-2 font-mono text-[13px] leading-5 text-foreground",
          horizontalRule: "my-2 h-px bg-border",
          table: "border-l border-t border-border",
          tableCell: "border-b border-r border-border px-2 py-1",
          tableHeader: "border-b border-r border-border bg-muted px-2 py-1 font-semibold",
        },
        marks: { bold: "font-semibold", italic: "italic", code: "rounded bg-muted font-mono text-[13px]", link: "underline", strike: "line-through" },
      }}
      bubbleMenu={
        picked() ? (
          <View class="flex-row gap-0.5 rounded-(--radius) border border-border bg-popover p-1 shadow-lg">
            <Each of={FORMATS}>
              {(f) => (
                <Base onPress={() => void editor.run(command(f().run))} accessibilityLabel={f().label} class="size-7 items-center justify-center rounded-md hover:bg-accent">
                  <Icon name={f().icon} class="tint-popover-foreground" />
                </Base>
              )}
            </Each>
          </View>
        ) : undefined
      }
    />
  );
}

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

function Source(props: { id: string }) {
  const id = props.id;
  let editor: EditorRef | undefined;
  let text = bodyOf(id);
  focusable("note", () => editor?.focus());
  let at = 0;
  let head = { line: 0, column: 0 };
  // Vim's own changes, which come back as events, perhaps after a later key.
  let echoes: string[] = [];
  let carets: number[] = [];
  const state = signal(start());
  const focused = signal(false);
  // A selection ends after its last character, where Vim's caret is on it.
  const ahead = signal(false);
  atCaret = () => timeBefore(`${text.slice(0, at)}${text.slice(at).split("\n")[0]}`);

  const place = (offset: number) => {
    const before = text.slice(0, offset);
    return { line: before.split("\n").length - 1, column: offset - (before.lastIndexOf("\n") + 1) };
  };
  const offset = (p: { line: number; column: number }) =>
    text.split("\n").slice(0, p.line).reduce((sum, l) => sum + l.length + 1, 0) + p.column;

  // The mouse, the arrows and undo leave the caret after a line's last
  // character. Later, as its news may come before the text's.
  const settle = () => setTimeout(() => {
    if (!editor || !settings().vim || state().mode !== "normal") return;
    const on = onLine(text, at);
    if (on === at) return;
    at = on;
    carets.push(at);
    editor.setSelections([{ anchor: place(at), head: place(at) }]);
  });

  const active = computed(() => focused() && windowState()?.focused !== false);
  const caret = () => {
    if (!settings().vim || state().mode === "insert") return "";
    // Its opacity takes the place of the editor's, which hides it by itself.
    return active() ? `w-2 opacity-50 ${ahead() ? "-translate-x-2" : ""}` : "opacity-0";
  };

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

  const act = (name: string) => {
    if (!editor) return;
    const { register } = state();
    const done = press(state(), text, at, name);
    // Pressed just after `i`, before the keys were let go of: it is text.
    if (!done) return name.length === 1 ? editor.insert(name) : undefined;
    // As Vim with `clipboard=unnamedplus`: what is deleted goes there too.
    if (done.vim.register !== register && done.vim.register.text) void Clipboard.writeText(toClipboard(done.vim.register)).catch(notify);
    if (done.command) {
      state.set(done.vim);
      return editor.run(done.command);
    }
    if (done.edit) {
      const { from, to, text: put } = done.edit;
      editor.edit([{ range: { start: place(from), end: place(to) }, text: put }]);
      text = text.slice(0, from) + put + text.slice(to);
      echoes.push(text);
    }
    at = done.at;
    state.set(done.vim);
    const visual = done.vim.mode === "visual" || done.vim.mode === "line";
    const [from, to] = visual ? selected(done.vim, text, at) : [at, at];
    const back = visual && at < done.vim.anchor;
    carets.push(back ? from : to);
    editor.setSelections([{ anchor: place(back ? to : from), head: place(back ? from : to) }]);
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

  return (
    <View class="min-h-0 w-full max-w-[720px] flex-1 self-center pl-5 pr-2">
      <Editor
        ref={(r) => (editor = r)}
        autoFocus={isNew(id)}
        value={bodyOf(id)}
        onChange={({ value }) => {
          const echo = echoes.indexOf(value);
          if (echo >= 0) echoes = echoes.slice(echo + 1);
          else {
            text = value;
            echoes = [];
            // The caret's news may come before the text's.
            at = offset(head);
            settle();
          }
          updateNote(id, { body: value });
        }}
        onSelectionChange={({ selections }) => {
          const last = selections.at(-1);
          if (!last) return;
          head = last.head;
          const to = offset(head);
          ahead.set(offset(last.anchor) < to && head.column > 0);
          const echo = carets.indexOf(to);
          if (echo >= 0) return void (carets = carets.slice(echo + 1));
          carets = [];
          const from = offset(last.anchor);
          at = to;
          const { mode } = state();
          // The mouse selects and lets go of a selection too.
          if (mode === "insert" || !settings().vim) return;
          if (from !== to) {
            state.set({ ...state(), mode: "visual", anchor: from < to ? from : from - 1 });
            at = from < to ? to - 1 : to;
          } else if (mode !== "normal") state.set({ ...state(), mode: "normal" });
          settle();
        }}
        onFocus={() => (focused.set(true), (editing = true))}
        onBlur={() => (focused.set(false), (editing = false))}
        language="markdown"
        softWrap
        lineNumbers={false}
        folding={false}
        indentGuides={false}
        activeLine={false}
        autoClose={false}
        scrollBeyondLastLine={false}
        lineHeight={22}
        placeholder={PLACEHOLDER}
        accessibilityLabel="Note, as Markdown"
        classes={{ caret: caret() }}
        class="min-h-0 flex-1"
      />
      <If when={settings().vim}>
        <Text class="px-1 py-1 text-xs font-medium text-muted-foreground">{NAMES[state().mode]}</Text>
      </If>
    </View>
  );
}
