import { computed, effect, Scroll, type ScrollRef, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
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
                  ? t("agent_view.none")
                  : material()
                    ? t("agent_view.pick")
                    : t("agent_view.empty")}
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
        {t("agent_view.not_found")}
      </Text>
      <Button icon="terminal" label={t("agent_view.set_up")} onPress={() => openSettings()} class="self-start" />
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
            <Button icon={task().icon} tint={task().tint} label={t(`tasks.${task().name}`)} disabled={props.running || !props.material} onPress={() => void ask(props.note.id, t(`tasks.${task().name}`), task().prompt)} />
          )}
        </Each>
      </View>
      <View class="flex-row items-end gap-2">
        <TextArea value={text()} onChange={text.set} onSubmit={send} onRef={(input) => focusable("ask", () => input.focus())} label={t("keys.ask")} placeholder={t("agent_view.placeholder")} class="max-h-32 min-h-9 flex-1" />
        <Base
          onPress={send}
          disabled={!ready() || !text().trim()}
          accessibilityLabel={t("agent_view.send")}
          class="size-9 items-center justify-center rounded-(--radius) bg-primary hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45"
        >
          <Icon name="arrowUp" class="tint-primary-foreground" />
        </Base>
      </View>
      <View class="-mx-2 -mb-2 flex-row items-center justify-between">
        <Select
          plain
          label={t("agent_view.reads")}
          icon="notebook"
          value={from()}
          items={[
            { value: "note", title: t("agent_view.this_note") },
            { value: "all", title: t("note_view.all") },
          ]}
          onChange={(value) => from.set(value as "note" | "all")}
        />
        <Select plain label={t("agent")} icon="sparkles" value={agent()?.id ?? ""} items={agents().map((a) => ({ value: a.id, title: a.name }))} onChange={(id) => change({ agent: id })} />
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
        <IconButton icon={copied.on() ? "check" : "copy"} label={copied.on() ? t("copied") : t("agent_view.copy")} onPress={copy} />
        <IconButton icon="trash" label={t("agent_view.delete")} onPress={remove} />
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
          <Text class="text-xs text-muted-foreground">{t(props.run.text ? "agent_view.writing" : "agent_view.is_reading", { agent: props.run.agent })}</Text>
        </View>
        <Button label={t("cancel")} onPress={() => cancelRun(props.run.id)} />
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
