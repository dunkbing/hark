import { setLocale } from "nsh/i18n";
import { expect, open, test } from "nsh/test";
import { resolve } from "path";
import { pathToFileURL } from "url";
import { markdown, timeBefore, titleOf, withSpeech } from "./src/store/notes";
import { said } from "./src/store/said";
import { replacer, terms } from "./src/store/words";
import { readableOn } from "./src/ui/accent";
import type { RichNodeJSON } from "nsh/base";
import { blocks, replace, textOf } from "./src/ui/blocks";
import { press, start as startVim } from "./src/ui/vim";

const NOW = Date.now();
const base = { title: "", created: NOW, body: "", segments: [], seconds: 0, language: "", replies: [] };
const NOTES = [
  {
    ...base,
    id: "a",
    title: "Launch plan",
    segments: [
      { mine: true, start: 1, end: 4, text: "Let's ship on Friday." },
      { mine: false, start: 5, end: 8, text: "I will write the release notes." },
    ],
    seconds: 65,
    language: "en",
  },
  { ...base, id: "b", created: NOW - 86_400_000, body: "Buy oat milk\nand bread" },
];

interface Run {
  prompt: string;
  agent: string;
  files: { name: string; text: string }[];
}

async function start(size: { width: number; height: number }, answer: (run: Run) => string | null = () => "Done.", notes = NOTES, more: { platform?: "linux" | "macos"; ytdlp?: boolean; settings?: object; clipboard?: string; noCommand?: boolean; installed?: boolean; locale?: string } = {}) {
  const saved: { id: string; title: string; body: string; replies: unknown[] }[] = [];
  const removed: string[] = [];
  const runs: Run[] = [];
  const files: string[] = [];
  const cancelKeys: string[][] = [];
  const app = await open("./App.tsx", {
    platform: more.platform ?? "linux",
    locale: more.locale ?? "en-US",
    ...size,
    clipboard: more.clipboard ?? null,
    storage: {
      settings: JSON.stringify({ languages: ["en"], shortcut: "", again: "", agentPanel: true, ...more.settings }),
    },
    modules: {
      dictation: {
        "Notes.carryOver": async () => undefined,
        "Notes.all": async () => notes,
        "Notes.save": async (note) => void saved.push(note as (typeof saved)[number]),
        "Notes.remove": async (id) => void removed.push(id as string),
        "Insert.allowed": async () => false,
        // English is ready to use, but on a first run.
        "Models.state": async () => ({ installed: notes.length || more.installed ? ["en-ru-uk"] : [], downloads: [] }),
        // A real run is resolved by the engine; the names stand for how it ends.
        "Recorder.transcribe": async (options) => {
          const { path } = options as unknown as { path: string };
          files.push(path);
          if (path.includes("broken")) throw new Error("The file is damaged.");
          const segments = path.includes("music") ? [] : [{ mine: true, start: 0, end: 2, text: "Welcome to the show." }];
          return { segments, text: "", language: "en", seconds: 2, interrupted: false };
        },
        "Recorder.start": async (options) => (cancelKeys.push((options as unknown as { cancelKeys: string[] }).cancelKeys), { segments: [{ mine: true, start: 0, end: 2, text: "The last word." }], text: "", language: "en", seconds: 2, interrupted: false }),
        "Videos.available": async () => more.ytdlp ?? false,
        "Videos.fetch": async (url) => {
          files.push(url as string);
          if ((url as string).includes("gone")) throw new Error("yt-dlp could not get this video: Video unavailable.");
          return (url as string).includes("cancelled") ? null : { path: "/tmp/sound.webm", title: "Me at the zoo" };
        },
        "Videos.clear": async () => void files.push("cleared"),
        "Install.command": async (on) => {
          files.push(`command ${on}`);
          if (more.noCommand) throw new Error("This build of TinyScribe has no command to add.");
        },
        "Agents.installed": async () => [{ id: "claude", name: "Claude Code" }],
        "Agents.run": async (run) => {
          runs.push(run as unknown as Run);
          return answer(run as unknown as Run);
        },
      },
    },
  });
  return { app, saved, removed, runs, files, cancelKeys };
}

const WIDE = { width: 1200, height: 800 };
const NARROW = { width: 420, height: 800 };

test("asks for a language on the first run", async () => {
  const { app } = await start(WIDE, undefined, []);
  await app.waitFor("text:What do you speak?");
  await app.type("label:Search 94 languages", "ukr");
  expect(app.shows("text:Ukrainian")).toBe(true);
  expect(app.shows("text:Spanish")).toBe(false);
});

test("the first run waits for Continue after a language is ready", async () => {
  const { app } = await start(WIDE, undefined, [], { settings: { languages: [] }, installed: true });
  await app.waitFor("text:What do you speak?");
  expect(app.enabled("text:Continue")).toBe(false);
  await app.press("text:Add");
  await app.waitFor("text:Ready");
  expect(app.shows("text:What do you speak?")).toBe(true);
  await app.press("text:Continue");
  await app.waitFor("text:Press Record and talk.");
});

test("the first run fits a small window without scrolling", async () => {
  const { app } = await start({ width: 380, height: 520 }, undefined, []);
  await app.waitFor("text:English");
  expect(app.shows("text:Japanese")).toBe(false);
  await app.type("label:Search 94 languages", "an");
  await app.waitFor("text:41 more. Keep typing to find yours.");
  const big = await start({ width: 1180, height: 760 }, undefined, []);
  await big.app.waitFor("text:Japanese");
  expect(big.app.texts().filter((t) => /^(English|Vietnamese|Spanish)$/.test(t))).toEqual(["English", "Vietnamese", "Spanish"]);
});

test("speaks the system's language, or the one chosen in Settings", async () => {
  const { app } = await start(WIDE, undefined, NOTES, { locale: "vi-VN" });
  await app.waitFor("label:Tìm ghi chú");
  expect(app.shows("text:Launch plan")).toBe(true);
  await app.keyboard.press("ctrl+,");
  await app.waitFor("text:Ngôn ngữ ứng dụng");
  await app.press("label:Ngôn ngữ ứng dụng");
  await app.press("text:日本語");
  await app.waitFor("text:アプリの表示言語");
  await app.press("text:話す言語");
  await app.waitFor("text:英語");
  await app.keyboard.press("escape");
  expect(app.shows("label:ノートを検索")).toBe(true);

  const chosen = await start(WIDE, undefined, NOTES, { locale: "vi-VN", settings: { appLanguage: "en" } });
  await chosen.app.waitFor("label:Search notes");
});

test("finds a language by its name without accents, or in English", async () => {
  const { app } = await start(WIDE, undefined, [], { locale: "vi-VN" });
  await app.waitFor("text:Bạn nói tiếng gì?");
  await app.type("label:Tìm trong 94 ngôn ngữ", "tieng duc");
  expect(app.shows("text:Tiếng Đức")).toBe(true);
  await app.clear("label:Tìm trong 94 ngôn ngữ");
  await app.type("label:Tìm trong 94 ngôn ngữ", "ukr");
  expect(app.shows("text:Tiếng Ukraina")).toBe(true);
});

test("says what the Rust side says in the language of the app", () => {
  setLocale("vi");
  expect(said(new Error("The file is damaged: end of stream"))).toBe("Tệp bị hỏng: end of stream");
  expect(said("Codex failed (exit status: 1). Not logged in")).toBe("Codex gặp lỗi (exit status: 1). Not logged in");
  expect(said("yt-dlp could not be started: missing")).toBe("Không khởi động được yt-dlp: missing");
  expect(said("Something else")).toBe("Something else");
  setLocale(null);
});

test("lists the notes and finds one by its text", async () => {
  const { app } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  expect(app.shows("text:Buy oat milk")).toBe(true);
  expect(app.shows("text:Yesterday")).toBe(true);
  await app.type("label:Search notes", "release");
  expect(app.shows("text:Launch plan")).toBe(true);
  expect(app.shows("text:Buy oat milk")).toBe(false);
});

test("shows the transcript in the note, and keeps edits", async () => {
  const { app, saved } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  await app.waitFor("text:[00:05] Others: I will write the release notes.");
  await app.type("label:Note", "");
  await app.keyboard.press("ctrl+end");
  await app.type("label:Note", " Ask legal.");
  await app.wait(600);
  expect(saved.at(-1)?.body).toBe("- **[00:01] Me:** Let's ship on Friday.\n- **[00:05] Others:** I will write the release notes. Ask legal.");
});

test("gives a note to the agent and keeps the answer", async () => {
  const { app, saved, runs } = await start(WIDE, () => "Ship on **Friday**.");
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  await app.press("text:Summarize");
  await app.waitFor("label:Copy answer");
  expect(runs[0]?.agent).toBe("claude");
  expect(runs[0]?.prompt).toContain("**[00:05] Others:** I will write the release notes.");
  expect(runs[0]?.prompt.includes("oat milk")).toBe(false);
  expect(runs[0]?.files).toEqual([]);
  await app.wait(600);
  expect(saved.at(-1)?.replies.length).toBe(1);
});

test("shows the newest answer last, and stays there until scrolled up", async () => {
  const long = (what: string) => Array.from({ length: 30 }, (_, i) => `${what} ${i}`).join("\n\n");
  const replies = ["First", "Second"].map((title, at) => ({ id: title, agent: "Claude Code", title, text: long(title), at }));
  const { app } = await start(WIDE, () => long("Third"), [{ ...base, id: "a", title: "Chat", body: "Words", segments: [], replies: replies as never[] }]);
  await app.waitFor("text:Chat");
  await app.press("text:Chat");
  await app.wait(200);
  const seen = (text: string) => {
    const box = app.layout(`text:${text}`);
    return !!box && !box.clipped;
  };
  expect(seen("Second 29")).toBe(true);
  expect(seen("First 0")).toBe(false);
  await app.press("text:Summarize");
  await app.waitFor("text:Third 29");
  await app.wait(200);
  expect(seen("Third 29")).toBe(true);
  const order = app.texts().filter((t) => ["First", "Second", "Summarize"].includes(t));
  expect(order.slice(0, 3)).toEqual(["First", "Second", "Summarize"]);
});

test("keeps nothing of a cancelled answer", async () => {
  const { app, saved } = await start(WIDE, () => null);
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  await app.press("text:Summarize");
  await app.wait(600);
  expect(app.shows("label:Copy answer")).toBe(false);
  expect(saved.length).toBe(0);
});

test("on a narrow window shows the list or the note, with the agent as a tab", async () => {
  const { app } = await start(NARROW);
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  expect(app.shows("label:Search notes")).toBe(false);
  expect(app.shows("label:Note")).toBe(true);
  await app.press("text:Agent");
  expect(app.shows("text:Summarize")).toBe(true);
  await app.press("label:All notes");
  expect(app.shows("label:Search notes")).toBe(true);
});

test("deletes a note only once confirmed", async () => {
  const { app, removed } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  await app.press("label:More");
  await app.press("text:Delete note");
  await app.waitFor("text:Delete this note?");
  expect(removed).toEqual([]);
  await app.press("role:button[Delete note]");
  await app.wait(300);
  expect(removed).toEqual(["a"]);
});

test("writes the user's words, and leaves Esc to other apps unless dictating", async () => {
  const { app, saved, cancelKeys } = await start(WIDE, undefined, NOTES, { settings: { vocabulary: "Kubernetes\nlast word = final say" } });
  await app.waitFor("text:Launch plan");
  await app.press("text:Record");
  await app.wait(700);
  expect(saved.at(-1)?.body).toContain("The final say.");
  expect(cancelKeys).toEqual([[]]);
});

test("the list ends with a way to donate", async () => {
  const { app } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.press("text:Donate");
  await app.waitFor("text:Buy me a coffee");
});

test("asks for a donation seldom, and only after a while", async () => {
  const day = 86_400_000;
  const used = (days: number) => Array.from({ length: 10 }, (_, i) => ({ ...base, id: `n${i}`, title: `Note ${i}`, seconds: 5, created: NOW - days * day }));
  const record = async (notes: typeof NOTES, askedToDonate: number | "never" = 0) => {
    const { app } = await start(WIDE, undefined, notes, { settings: { askedToDonate } });
    await app.waitFor("text:Record");
    await app.press("text:Record");
    await app.wait(700);
    return app;
  };
  const asks = "text:Don't ask again";
  expect((await record(NOTES)).shows(asks)).toBe(false);
  expect((await record(used(3))).shows(asks)).toBe(false);
  expect((await record(used(20), NOW - 30 * day)).shows(asks)).toBe(false);
  expect((await record(used(20), "never")).shows(asks)).toBe(false);
  expect((await record(used(20), NOW - 100 * day)).shows(asks)).toBe(true);

  const app = await record(used(20));
  expect(app.shows(asks)).toBe(true);
  await app.press("text:Donate");
  await app.waitFor("text:Buy me a coffee");
  expect(app.shows("text:Ko-fi")).toBe(true);
  expect(app.shows(asks)).toBe(false);
});

test("replaces whole words, once and whatever their case", () => {
  const words = "Kubernetes\nE=mc2\nmy email = me@$&.com\nmy = your\nemail address = my email\n東京 = Tokyo\nc++ = C plus plus\n = nothing";
  expect(terms(words)).toEqual(["Kubernetes", "E=mc2", "= nothing"]);
  const replace = replacer(words);
  expect(replace("My  email is in myself, my email.")).toBe("me@$&.com is in myself, me@$&.com.");
  expect(replace("The email address of my cat")).toBe("The my email of your cat");
  expect(replace("今日は東京です, c++!")).toBe("今日はTokyoです, C plus plus!");
  expect(replacer("Kubernetes")("as it was")).toBe("as it was");
});

test("speaks of macOS on macOS, and asks to be allowed to paste", async () => {
  const { app } = await start(WIDE, undefined, NOTES, { platform: "macos" });
  await app.waitFor("text:Launch plan");
  await app.press("label:Settings");
  await app.press("text:Shortcuts");
  await app.waitFor("text:Allow…");
  expect(app.shows("text:macOS asks you to allow both, under Accessibility.")).toBe(true);
});

test("hides and shows the panes, and opens settings over the note", async () => {
  const { app } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  await app.press("label:Settings");
  await app.waitFor("text:Names and terms");
  expect(app.shows("text:[00:01] Me: Let's ship on Friday.")).toBe(true);
  await app.press("text:About");
  expect(app.shows("text:Check for updates")).toBe(true);
  expect(app.shows("text:TinyScribe is free")).toBe(true);
  await app.press("label:Close settings");
  await app.press("label:Hide sidebar");
  expect(app.shows("label:Search notes")).toBe(false);
  await app.press("label:Show sidebar");
  expect(app.shows("label:Search notes")).toBe(true);
  await app.press("label:Hide agent");
  expect(app.shows("text:Summarize")).toBe(false);
  await app.press("label:Show agent");
  expect(app.shows("text:Summarize")).toBe(true);
});

test("adds the command for agents, and keeps it up to date", async () => {
  const { app, files } = await start(WIDE);
  await app.press("label:Settings");
  await app.press("label:Let agents use TinyScribe");
  await app.waitFor("text:Let agents use TinyScribe");
  expect(files).toEqual(["command true"]);
  await app.press("label:Let agents use TinyScribe");
  await app.wait(50);
  expect(files).toEqual(["command true", "command false"]);

  const again = await start(WIDE, undefined, NOTES, { settings: { command: true } });
  await again.app.waitFor("text:Launch plan");
  await again.app.wait(50);
  expect(again.files).toEqual(["command true"]);

  const without = await start(WIDE, undefined, NOTES, { noCommand: true });
  await without.app.press("label:Settings");
  await without.app.press("label:Let agents use TinyScribe");
  await without.app.waitFor("text:This build of TinyScribe has no command to add.");
});

test("is used from the keyboard", async () => {
  const { app, saved } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.keyboard.press("ctrl+f");
  await app.wait(100);
  await app.keyboard.press("down");
  await app.waitFor("label:Note");
  expect(app.shows("text:[00:01] Me: Let's ship on Friday.")).toBe(true);
  await app.keyboard.press("down");
  await app.waitFor("text:Buy oat milk\nand bread");
  await app.keyboard.press("ctrl+shift+tab");
  await app.waitFor("text:[00:01] Me: Let's ship on Friday.");
  await app.keyboard.press("ctrl+shift+m");
  await app.waitFor("label:Note, as Markdown");
  await app.keyboard.press("ctrl+shift+m");
  await app.waitFor("label:Note");
  await app.keyboard.press("ctrl+alt+s");
  expect(app.shows("label:Search notes")).toBe(false);
  await app.keyboard.press("ctrl+,");
  await app.press("text:Shortcuts");
  await app.waitFor("text:Switch between formatted text and Markdown");
  // Nothing changes behind the settings.
  await app.keyboard.press("ctrl+alt+s");
  await app.keyboard.press("ctrl+,");
  expect(app.shows("label:Search notes")).toBe(false);
  await app.keyboard.press("ctrl+shift+a");
  await app.wait(700);
  expect(saved.length).toBe(0);
});

test("writes on the system's accent in what reads on it", () => {
  expect(readableOn("#ffc600")).toBe("#000000");
  expect(readableOn("#007aff")).toBe("#ffffff");
});

test("edits a note as Markdown, with Vim's keys when wanted", async () => {
  const { app, saved } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.press("label:Settings");
  await app.press("label:Vim mode");
  await app.press("label:Close settings");
  await app.press("text:Buy oat milk");
  await app.press("label:Edit as Markdown");
  await app.waitFor("text:NORMAL");
  await app.type("label:Note, as Markdown", "");
  for (const key of ["g", "g", "d", "w", "shift+1", "shift+a"]) await app.keyboard.press(key);
  await app.waitFor("text:INSERT");
  await app.type("label:Note, as Markdown", "!");
  await app.keyboard.press("Escape");
  await app.waitFor("text:NORMAL");
  // The editor's own End goes after the last character; Vim's caret does not.
  for (const key of ["End", "x"]) {
    await app.keyboard.press(key);
    await app.wait(50);
  }
  await app.wait(600);
  expect(saved.at(-1)?.body).toBe("oat milk\nand bread");
  await app.press("label:Edit as formatted text");
  // Who was writing goes on writing.
  await app.wait(200);
  await app.keyboard.press("mod+shift+m");
  await app.wait(200);
  await app.keyboard.press("i");
  await app.waitFor("text:INSERT");
  await app.press("label:Edit as formatted text");
  expect(app.shows("text:NORMAL")).toBe(true);
});

test("keeps tables, tasks and images when a note is edited as formatted text", async () => {
  const body = "| Who | What |\n| --- | --- |\n| Me | Notes |\n\n- [x] done\n- [ ] not yet\n\nSee ![a chart](a.png) here, or [![a map](b.png)](https://example.com).\n\nEnd";
  const { app, saved } = await start(WIDE, undefined, [{ ...base, id: "t", title: "Table", body, segments: [] }]);
  await app.waitFor("text:Table");
  await app.press("text:Table");
  await app.waitFor("text:not yet");
  await app.type("label:Note", "!");
  await app.wait(700);
  const now = saved.at(-1)?.body ?? "";
  expect(now.replace("!", "")).toBe(body);
  expect(now).toMatch(/!/);
});

test("exports the note without the agent's answers", () => {
  const note = { ...base, id: "x", title: "Plan", body: "Ship it.", replies: [{ id: "r", agent: "Claude Code", title: "Summarize", text: "Secret", at: 0 }] };
  expect(markdown(note)).toMatch(/^# Plan\n\n.+\n\nShip it\.\n$/);
});

test("yanks to the clipboard and pastes from it in Vim mode", async () => {
  const { app, saved } = await start(WIDE, undefined, NOTES, { settings: { vim: true, source: true }, clipboard: "from elsewhere\r\n" });
  await app.waitFor("text:Buy oat milk");
  await app.press("text:Buy oat milk");
  await app.waitFor("text:NORMAL");
  await app.type("label:Note, as Markdown", "");
  // Pressed without a pause: `j` waits for the clipboard.
  for (const key of ["g", "g", "p", "j", "y", "y"]) await app.keyboard.press(key);
  await app.wait(700);
  expect(saved.at(-1)?.body).toBe("Buy oat milk\nfrom elsewhere\nand bread");
  expect(app.clipboard()).toBe("and bread\n");
  for (const key of ["0", "d", "w", "shift+p"]) await app.keyboard.press(key);
  await app.wait(700);
  expect(app.clipboard()).toBe("and ");
  expect(saved.at(-1)?.body).toBe("Buy oat milk\nfrom elsewhere\nand bread");
});

test("takes Vim's keys in formatted text, and keeps what a line is", async () => {
  const body = "# Plan 🎮\n\n- [ ] one **two**\n- [x] three\n- [ ] four\n\nThe end";
  const { app, saved } = await start(WIDE, undefined, [{ ...base, id: "v", title: "Vim", body, segments: [] }], { settings: { vim: true }, clipboard: "" });
  await app.waitFor("text:Vim");
  await app.press("text:Vim");
  await app.waitFor("text:NORMAL");
  await app.type("label:Note", "");
  const press = async (...keys: string[]) => {
    for (const key of keys) await app.keyboard.press(key);
    await app.wait(700);
    return saved.at(-1)?.body;
  };
  // A task moves as a task.
  expect(await press("g", "g", "j", "j", "d", "d", "p")).toBe("# Plan 🎮\n\n- [ ] one **two**\n- [ ] four\n- [x] three\n\nThe end");
  expect(app.clipboard()).toBe("- [x] three\n");
  // Within a line, the marks stay.
  expect(await press("g", "g", "j", "d", "w")).toBe("# Plan 🎮\n\n- [ ] **two**\n- [ ] four\n- [x] three\n\nThe end");
  expect(await press("u")).toBe("# Plan 🎮\n\n- [ ] one **two**\n- [ ] four\n- [x] three\n\nThe end");
  // A new line in a list is an item, to be typed in.
  await press("g", "g", "j", "o");
  await app.waitFor("text:INSERT");
  await app.type("label:Note", "new");
  await app.keyboard.press("Escape");
  await app.waitFor("text:NORMAL");
  expect(await press("shift+g", "shift+v", "k", "d")).toBe("# Plan 🎮\n\n- [ ] one **two**\n- [ ] new\n- [ ] four");
  expect(await press("u")).toBe("# Plan 🎮\n\n- [ ] one **two**\n- [ ] new\n- [ ] four\n- [x] three\n\nThe end");
});

test("changes a formatted note by lines", () => {
  const p = (text: string) => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] });
  const li = (...content: RichNodeJSON[]) => ({ type: "listItem", content });
  const ul = (...content: RichNodeJSON[]) => ({ type: "bulletList", content });
  const doc = (...content: RichNodeJSON[]) => ({ type: "doc", content }) as RichNodeJSON;
  const make = () => doc(p("a"), ul(li(p("b"), ul(li(p("c")), li(p("d"))))), { type: "codeBlock", content: [{ type: "text", text: "x\ny" }] }, p("e"));
  expect(textOf(blocks(make()))).toBe("a\nb\nc\nd\nx\ny\ne");
  const edit = (from: number, to: number, text: string) => {
    const d = make();
    const range = replace(blocks(d), from, to, text);
    return range ?? textOf(blocks(d));
  };
  // Lines that go, with what is inside the item left in its place.
  const d = make();
  replace(blocks(d), 2, 4, "");
  expect(d.content?.[1]).toEqual(ul(li(p("c")), li(p("d"))));
  expect(edit(0, 2, "")).toBe("b\nc\nd\nx\ny\ne");
  expect(edit(11, 13, "")).toBe("a\nb\nc\nd\nx\ny");
  expect(edit(10, 12, "")).toBe("a\nb\nc\nd\nx\ne");
  expect(edit(1, 3, " ")).toBe("a \nc\nd\nx\ny\ne");
  // New ones: under, over, and in code, where the editor does it.
  expect(edit(3, 3, "\n")).toBe("a\nb\n\nc\nd\nx\ny\ne");
  expect(edit(6, 6, "\n")).toBe("a\nb\nc\n\nd\nx\ny\ne");
  expect(edit(9, 9, "\n")).toEqual({ from: 24, to: 24 });
});

test("goes to a note or a command from the palette", async () => {
  const { app } = await start(WIDE, undefined, NOTES, { settings: { agentPanel: undefined } });
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  // The agent's panel is closed until it is asked for.
  expect(app.shows("text:Summarize")).toBe(false);
  await app.keyboard.press("mod+k");
  await app.waitFor("text:Commands");
  await app.type("label:Notes and commands", "oat");
  await app.keyboard.press("Enter");
  await app.waitFor("text:Buy oat milk\nand bread");
  expect(app.shows("text:Commands")).toBe(false);
  await app.keyboard.press("mod+k");
  await app.type("label:Notes and commands", "hide the agent");
  await app.keyboard.press("Enter");
  await app.waitFor("text:Summarize");
});

test("a new note is untitled until it is given a title", async () => {
  const { app, saved } = await start(WIDE, undefined, NOTES);
  await app.waitFor("text:Launch plan");
  await app.keyboard.press("mod+n");
  await app.waitFor("text:Untitled");
  await app.type("label:Note", "Some words");
  await app.wait(700);
  expect(saved.at(-1)).toMatchObject({ title: "Untitled", body: "Some words" });
  expect(app.shows("text:Untitled")).toBe(true);
});

test("adds a recording to the text a note has", () => {
  const said = [{ mine: true, start: 72, end: 74, text: "Run *all* tests." }];
  expect(withSpeech("", said, 72)).toBe("- **[01:12]** Run \\*all\\* tests.");
  const more = withSpeech("Agenda\n", said, 72);
  expect(more).toMatch(/^Agenda\n\n## 01:12 — Recorded .+\n\n- \*\*\[01:12\]\*\* Run/);
  expect(timeBefore(more)).toBe(72);
  expect(timeBefore("- **[1:02:09] Me:** Yes")).toBe(3729);
  expect(titleOf({ ...base, id: "x", body: "- **[00:00] Me:** Let's review." })).toBe("Let's review.");
});

test("scrolls to what was recorded into a long note", async () => {
  const body = Array.from({ length: 60 }, (_, i) => `Paragraph ${i}`).join("\n\n");
  const { app, saved } = await start(WIDE, undefined, [{ ...base, id: "long", title: "Long", body, segments: [] }]);
  await app.waitFor("text:Long");
  await app.press("text:Long");
  type Tree = ReturnType<typeof app.layoutTree>;
  const all = (nodes: Tree): Tree => nodes.flatMap((n) => [n, ...all(n.children)]);
  // How far above the window the note's text starts.
  const top = () => Math.min(...all(app.layoutTree()).map((n) => n.frame.y));
  expect(top()).toBe(0);
  await app.keyboard.press("ctrl+r");
  await app.wait(1000);
  expect(saved.at(-1)?.body.endsWith("- **[00:00]** The last word.")).toBe(true);
  expect(top()).toBeLessThan(-500);
});

/** The text and the caret after `keys`, with the caret at `at` first. */
function vim(text: string, at: number, keys: string[]) {
  let state = startVim();
  for (const key of keys) {
    const done = press(state, text, at, key);
    if (!done) throw new Error(`${key} is not taken`);
    state = done.vim;
    if (done.edit) text = text.slice(0, done.edit.from) + done.edit.text + text.slice(done.edit.to);
    at = done.at;
  }
  return [text, at, state.mode];
}

test("knows Vim's keys", () => {
  const text = "one two three\nfour\n\nfive";
  const cases: [number, string, string, number, string?][] = [
    [0, "dw", "two three\nfour\n\nfive", 0],
    [0, "2dw", "three\nfour\n\nfive", 0],
    [4, "cw", "one  three\nfour\n\nfive", 4, "insert"],
    [5, "diw", "one  three\nfour\n\nfive", 4],
    [0, "dd", "four\n\nfive", 0],
    [20, "dd", "one two three\nfour\n", 19],
    [0, "yyp", "one two three\none two three\nfour\n\nfive", 14],
    [4, "D", "one \nfour\n\nfive", 3],
    [0, "ftx", "one wo three\nfour\n\nfive", 4],
    [0, "dfe", " two three\nfour\n\nfive", 0],
    [0, "vex", " two three\nfour\n\nfive", 0],
    [0, "Vjd", "\nfive", 0],
    [0, "J", "one two three four\n\nfive", 13],
    [0, "rX", "Xne two three\nfour\n\nfive", 0],
    [0, "3x", " two three\nfour\n\nfive", 0],
    [0, "G", text, 20],
    [12, "j", text, 17],
    [0, "$", text, 12],
    [8, "b", text, 4],
    [0, "o", "one two three\n\nfour\n\nfive", 14, "insert"],
    [0, "A", text, 13, "insert"],
    [0, "ylP", `o${text}`, 0],
    [0, "!Z", text, 0],
  ];
  for (const [at, keys, after, caret, mode] of cases) {
    expect([keys, ...vim(text, at, [...keys])]).toEqual([keys, after, caret, mode ?? "normal"]);
  }
  expect(vim(text, 13, ["i", "escape"])).toEqual([text, 12, "normal"]);
  expect(vim(text, 0, ["d", "escape", "w"])).toEqual([text, 4, "normal"]);
});

/** A file as the system hands it over; Windows puts its drive first. */
const dropped = (name: string) => pathToFileURL(resolve("/tmp", name)).href;

test("transcribes dropped files into notes of their own", async () => {
  const { app, saved, files } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.dropFiles("text:Press Record and talk.", ["My show.mp4", "two.mp3", "photo.png"].map(dropped));
  await app.waitFor("text:two");
  expect(files).toEqual([resolve("/tmp/My show.mp4"), resolve("/tmp/two.mp3")]);
  expect(app.shows("text:My show")).toBe(true);
  expect(app.shows("text:[00:00] Welcome to the show.")).toBe(true);
  expect(app.shows("text:TinyScribe takes audio and video files only.")).toBe(true);
  await app.wait(600);
  expect(saved.map((n) => n.title).sort()).toEqual(["My show", "two"]);
});

test("transcribes a YouTube link where yt-dlp is installed", async () => {
  const without = await start(WIDE);
  await without.app.waitFor("text:Launch plan");
  await without.app.keyboard.press("ctrl+shift+o");
  expect(without.app.shows("text:Transcribe a YouTube link")).toBe(false);

  const { app, saved, files } = await start(WIDE, undefined, NOTES, { ytdlp: true });
  await app.waitFor("text:Launch plan");
  const ask = async (link: string) => {
    await app.press("label:Transcribe");
    await app.press("text:YouTube link…");
    await app.type("label:Link", link);
    await app.press("role:button[Transcribe]");
    await app.wait(600);
  };
  const link = "https://youtu.be/jNQXAC9IVRw";
  await ask(link);
  expect(saved.at(-1)?.title).toBe("Me at the zoo");
  expect(saved.at(-1)?.body).toBe(`[${link}](${link})\n\n- **[00:00]** Welcome to the show.`);
  expect(files).toEqual([link, "/tmp/sound.webm", "cleared"]);
  await ask("https://youtu.be/gone");
  expect(app.shows("text:yt-dlp could not get this video: Video unavailable.")).toBe(true);
  await ask("https://youtu.be/cancelled");
  expect(app.shows("text:Video")).toBe(false);
});

test("a file without speech or that is damaged leaves no note", async () => {
  const { app, saved } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.dropFiles("text:Press Record and talk.", [dropped("music.mp3")]);
  await app.waitFor("text:No speech was heard in “music.mp3”.");
  await app.dropFiles("text:Launch plan", [dropped("broken.mp4")]);
  await app.waitFor("text:“broken.mp4”: The file is damaged.");
  await app.wait(600);
  expect(app.shows("text:music")).toBe(false);
  expect(app.shows("text:broken")).toBe(false);
  expect(saved.length).toBe(0);
});
