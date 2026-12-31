// A note's Markdown, edited as formatted text or as it is written.
import { computed, effect, signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { Button as Base, command, createRichEditor, Editor, type EditorRef, RichEditor, type RichEditorRef, type RichNodeJSON, deleteRange, insertText, redo, setTextSelection, undo, StarterKit, TableKit } from "nsh/base";
import type { Note } from "dictation";
import { isEmpty, noteById, timeBefore, updateNote } from "../store/notes";
import { playFrom, playingNote, playOrPause } from "../store/player";
import { change, settings } from "../store/settings";
import { Icon, type IconName } from "../ui/icon";
import { focus, focusable } from "../ui/keys";
import { onLine, press, selected } from "../ui/vim";
import { blocks, put, replace, step, take, textOf, toOffset, toPosition } from "../ui/blocks";
import { vimKeys } from "./vim";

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

const FORMATS: { icon: IconName; name: "bold" | "italic" | "heading" | "list"; run: string }[] = [
  { icon: "bold", name: "bold", run: "toggleBold" },
  { icon: "italic", name: "italic", run: "toggleItalic" },
  { icon: "heading", name: "heading", run: "toggleHeading" },
  { icon: "list", name: "list", run: "toggleBulletList" },
];

// Images stay in their line, and keep their links.
const EXTENSIONS = [StarterKit.configure({ image: { inline: true } }), TableKit];

function Rich(props: { id: string }) {
  const id = props.id;
  let last = bodyOf(id);
  const editor = createRichEditor({ content: last, format: "markdown", extensions: EXTENSIONS });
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

  const { state, active, focused, yanked, Line } = vimKeys((name) => act(name), () => settle());
  const vim = () => settings().vim && state().mode !== "insert";
  let at = 0;
  // The selection Vim made; another is the user's, with the mouse or the arrows.
  let mine = "";
  const now = () => `${editor.selection.anchor} ${editor.selection.head}`;
  /** As wide as the character it is on. */
  const width = signal(8);
  const measure = () => {
    const pos = editor.selection.head ?? 0;
    const [here, next] = [pos, pos + 1].map((p, i) => {
      try {
        return (editor.coordsAtPos(p, i ? -1 : 1) as { x: number } | null)?.x ?? 0;
      } catch {
        return 0; // The end of the document.
      }
    }) as [number, number];
    width.set(next - here > 2 && next - here < 40 ? next - here : 8);
  };
  const pick = (anchor: number, head: number) => {
    const all = blocks(editor.doc);
    editor.run(setTextSelection(toPosition(all, anchor), toPosition(all, head)));
    mine = now();
    setTimeout(measure);
  };
  const look = () => {
    if (mine === now()) return;
    const all = blocks(editor.doc);
    const [from, to] = [editor.selection.anchor ?? 0, editor.selection.head ?? 0].map((pos) => toOffset(all, pos)) as [number, number];
    at = to;
    if (!vim()) return;
    if (from !== to) {
      state.set({ ...state(), mode: "visual", anchor: from < to ? from : from - 1 });
      at = from < to ? to - 1 : to;
      mine = now();
    } else {
      if (state().mode !== "normal") state.set({ ...state(), mode: "normal" });
      at = onLine(textOf(all), to);
      pick(at, at);
    }
  };
  const settle = () => void setTimeout(() => vim() && look());
  const markdownOf = (content: RichNodeJSON[]) => plain(createRichEditor({ doc: { type: "doc", content }, extensions: EXTENSIONS }).getMarkdown());
  /** What follows is undone by itself, however soon it comes. */
  const apart = () => editor.dispatch({ steps: [], meta: { "closeHistory$": true } });
  /** Changes whole blocks, in one step to undo. */
  const rebuild = (doc: RichNodeJSON) => {
    const made = step(editor.doc, doc);
    if (made.from !== made.to || made.slice.content.length) editor.dispatch({ steps: [made] });
  };

  const act = (name: string) => {
    look();
    const doc = editor.doc;
    const all = blocks(doc);
    const text = textOf(all);
    const { register, mode, count } = state();
    if (mode === "normal" && !state().op && !state().wait && (name === "p" || name === "P") && register.lines) {
      const read = createRichEditor({ content: register.text, format: "markdown", extensions: EXTENSIONS }).doc.content ?? [];
      const nodes = Array.from({ length: Number(count) || 1 }, () => JSON.parse(JSON.stringify(read)) as RichNodeJSON[]).flat();
      const line = all.findLastIndex((b) => b.at <= at);
      const before = new Set(all.map((b) => b.node));
      put(all, at, nodes, name === "p");
      const first = blocks(doc).findIndex((b) => !before.has(b.node));
      apart();
      rebuild(doc);
      at = blocks(editor.doc)[first < 0 ? line : first]?.at ?? 0;
      state.set({ ...state(), count: "", column: null });
      return pick(at, at);
    }
    const done = press(state(), text, at, name);
    // Pressed just after `i`, before the keys were let go of: it is text.
    if (!done) return void (name.length === 1 && editor.run(insertText(name)));
    if (done.command) {
      state.set(done.vim);
      editor.run(done.command === "undo" ? undo() : redo());
      mine = "";
      return look();
    }
    let next = done.vim;
    if (next.register !== register) {
      // Lines go as Markdown, so that a task stays one.
      const taken = done.lines && take(all, ...done.lines);
      if (taken) next = { ...next, register: { text: markdownOf(taken), lines: true } };
      yanked(next.register);
    }
    if (done.edit) {
      apart();
      const range = replace(all, done.edit.from, done.edit.to, done.edit.text);
      if (!range) rebuild(doc);
      else if (done.edit.text) {
        editor.run(setTextSelection(range.from, range.to));
        editor.run(insertText(done.edit.text));
      } else if (range.from < range.to) editor.run(deleteRange(range));
    }
    at = done.at;
    state.set(next);
    const visual = next.mode === "visual" || next.mode === "line";
    const [from, to] = visual ? selected(next, textOf(blocks(editor.doc)), at) : [at, at];
    if (visual && at < next.anchor) pick(to, from);
    else pick(from, to);
  };

  return (
    <View class="min-h-0 flex-1">
      <RichEditor
        ref={(r) => (view = r)}
        editor={editor}
        autoFocus={isNew(id)}
        onChange={changed}
        onFocus={() => (focused.set(true), (editing = true))}
        onBlur={() => (focused.set(false), (editing = false))}
        onCompositionChange={({ composing }) => composing || (changed(), follow(bodyOf(id)))}
        onSelectionChange={() => {
          picked.set(editor.selection.type === "text" && editor.selection.anchor !== editor.selection.head);
          settle();
        }}
        styles={vim() ? { caret: { width: width(), opacity: active() ? 0.5 : 0 } } : {}}
        placeholder={t("editor.placeholder")}
        accessibilityLabel={t("note")}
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
                  <Base onPress={() => void editor.run(command(f().run))} accessibilityLabel={t(`editor.${f().name}`)} class="size-7 items-center justify-center rounded-md hover:bg-accent">
                    <Icon name={f().icon} class="tint-popover-foreground" />
                  </Base>
                )}
              </Each>
            </View>
          ) : undefined
        }
      />
      <Line class="w-full max-w-[720px] self-center px-6" />
    </View>
  );
}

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
  const { state, active, focused, yanked, Line } = vimKeys((name) => act(name), () => settle());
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
  // Its opacity takes the place of the editor's, which hides it by itself.
  const caret = () => (state().mode === "insert" || !settings().vim ? "" : active() ? `w-2 opacity-50 ${ahead() ? "-translate-x-2" : ""}` : "opacity-0");

  const settle = () => setTimeout(() => {
    if (!editor || !settings().vim || state().mode !== "normal") return;
    const on = onLine(text, at);
    if (on === at) return;
    at = on;
    carets.push(at);
    editor.setSelections([{ anchor: place(at), head: place(at) }]);
  });

  const act = (name: string) => {
    if (!editor) return;
    const { register } = state();
    const done = press(state(), text, at, name);
    // Pressed just after `i`, before the keys were let go of: it is text.
    if (!done) return name.length === 1 ? editor.insert(name) : undefined;
    if (done.vim.register !== register) yanked(done.vim.register);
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
        placeholder={t("editor.placeholder")}
        accessibilityLabel={t("editor.source")}
        classes={{ caret: caret() }}
        class="min-h-0 flex-1"
      />
      <Line />
    </View>
  );
}
