import { computed, effect, Scroll, type ScrollRef, signal, Text, View } from "nsh";
import { Button as Base, TextView } from "nsh/base";
import { Insert, type Note, type Reply } from "dictation";
import { agent, agents, ask, cancelRun, runOf, TASKS, type Run } from "../store/agents";
import { isEmpty, notes, updateNote } from "../store/notes";
import { change } from "../store/settings";
import { Button, IconButton } from "../ui/button";
import { flash, Select, TextArea } from "../ui/fields";
import { Icon } from "../ui/icon";
import { focusable } from "../ui/keys";
import { notify } from "../ui/overlays";
import { openSettings } from "./route";

/** What the user's agent made of a note, and asking it for more. */
export function AgentPanel(props: { note: Note }) {
  const run = () => runOf(props.note.id);
  const material = () => props.note.body.trim() !== "";
  let scroll: ScrollRef | undefined;
  // The newest answer is the last: it stays in view until the user scrolls up.
  let follows = true;
  let offset = 0;
  const follow = () => follows && scroll?.scrollTo({ y: 1e6, animated: false });
  const toEnd = () => {
    follows = true;
    setTimeout(follow);
  };
  // Not on every edit of the note, nor when an answer is done.
  const shown = computed(() => props.note.id);
  const asked = computed(() => run()?.id);
  effect(() => {
    if (shown()) toEnd();
  });
  effect(() => {
    if (asked()) toEnd();
  });
  return (
    <View class="min-h-0 flex-1">
      <Scroll
        ref={(r) => (scroll = r)}
        // A press on an answer leaves the note its caret.
        focusable={false}
        class="flex-1"
        onLayout={follow}
        onScroll={(e) => {
          const y = e.offset.y;
          if (y >= e.contentSize.height - e.size.height - 24) follows = true;
          else if (y < offset) follows = false;
          offset = y;
        }}
      >
        <View class="gap-7 px-5 py-5" onLayout={follow}>
          <If
            when={props.note.replies.length || run()}
            else={
              <Text class="text-[13px] leading-5 text-muted-foreground">
                {!agent()
                  ? "Bring your own agent. TinyScribe works with Claude Code, Codex and Gemini CLI, or any command that reads text and prints an answer."
                  : material()
                    ? "Pick a task below or ask for anything. The answer is kept with this note."
                    : "Record or write something for your agent to work on, or ask about all your notes."}
              </Text>
            }
          >
            <Each of={props.note.replies} key={(r) => r.id}>{(reply) => <Answer noteId={props.note.id} reply={reply()} />}</Each>
            <If when={run()}>{(r) => <Working run={r()} />}</If>
          </If>
        </View>
      </Scroll>
      <If when={agent()} else={<Connect />}>
        <Composer note={props.note} material={material()} running={run() !== null} />
      </If>
    </View>
  );
}

function Connect() {
  return (
    <View class="gap-3 border-t border-border p-4">
      <Text class="text-[13px] leading-5 text-muted-foreground">
        None was found on this computer. Install one and sign in, or enter your own command.
      </Text>
      <Button icon="terminal" label="Set up an agent" onPress={() => openSettings()} class="self-start" />
    </View>
  );
}

function Composer(props: { note: Note; material: boolean; running: boolean }) {
  const text = signal("");
  const from = signal<"note" | "all">("note");
  const some = () => notes().some((n) => !isEmpty(n));
  const ready = () => !props.running && (from() === "all" ? some() : props.material);
  const send = () => {
    const question = text().trim();
    if (!question || !ready()) return;
    void ask(props.note.id, question.length > 60 ? `${question.slice(0, 57)}…` : question, question, from());
    text.set("");
  };
  return (
    <View class="gap-3 border-t border-border px-4 pb-4 pt-3">
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={TASKS}>
          {(task) => (
            <Button icon={task().icon} tint={task().tint} label={task().title} disabled={props.running || !props.material} onPress={() => void ask(props.note.id, task().title, task().prompt)} />
          )}
        </Each>
      </View>
      <View class="flex-row items-end gap-2">
        <TextArea value={text()} onChange={text.set} onSubmit={send} onRef={(input) => focusable("ask", () => input.focus())} label="Ask your agent" placeholder="Ask for anything" class="max-h-32 min-h-9 flex-1" />
        <Base
          onPress={send}
          disabled={!ready() || !text().trim()}
          accessibilityLabel="Send"
          class="size-9 items-center justify-center rounded-(--radius) bg-primary hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45"
        >
          <Icon name="arrowUp" class="tint-primary-foreground" />
        </Base>
      </View>
      <View class="-mx-2 -mb-2 flex-row items-center justify-between">
        <Select
          plain
          label="What your agent reads"
          icon="notebook"
          value={from()}
          items={[
            { value: "note", title: "This note" },
            { value: "all", title: "All notes" },
          ]}
          onChange={(value) => from.set(value as "note" | "all")}
        />
        <Select plain label="Agent" icon="sparkles" value={agent()?.id ?? ""} items={agents().map((a) => ({ value: a.id, title: a.name }))} onChange={(id) => change({ agent: id })} />
      </View>
    </View>
  );
}

function Answer(props: { noteId: string; reply: Reply }) {
  const copied = flash();
  const copy = () => Insert.copy(props.reply.text).then(copied.show, notify);
  const remove = () => updateNote(props.noteId, (n) => ({ replies: n.replies.filter((r) => r.id !== props.reply.id) }));
  return (
    <View class="gap-2">
      <View class="flex-row items-center">
        <View class="min-w-0 flex-1">
          <Text role="header" class="text-sm font-semibold text-foreground" style={{ numberOfLines: 2 }}>{props.reply.title}</Text>
          <Text class="text-xs text-muted-foreground">{props.reply.agent}</Text>
        </View>
        <IconButton icon={copied.on() ? "check" : "copy"} label={copied.on() ? "Copied" : "Copy answer"} onPress={copy} />
        <IconButton icon="trash" label="Delete answer" onPress={remove} />
      </View>
      <Markdown text={props.reply.text} />
    </View>
  );
}

function Working(props: { run: Run }) {
  return (
    <View class="gap-2">
      <View class="flex-row items-center gap-2">
        <View class="min-w-0 flex-1">
          <Text class="text-sm font-semibold text-foreground" style={{ numberOfLines: 2 }}>{props.run.title}</Text>
          <Text class="text-xs text-muted-foreground">{props.run.text ? `${props.run.agent} is writing…` : `${props.run.agent} is reading…`}</Text>
        </View>
        <Button label="Cancel" onPress={() => cancelRun(props.run.id)} />
      </View>
      <If when={props.run.text}>
        <Markdown text={props.run.text} />
      </If>
    </View>
  );
}

function Markdown(props: { text: string }) {
  return (
    <TextView
      markdown={props.text}
      selectable
      links="open"
      class="text-sm leading-6 text-foreground"
      classes={{ heading1: "text-lg", heading2: "text-base", heading3: "text-sm" }}
    />
  );
}
