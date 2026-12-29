import { expect, open, test } from "nsh/test";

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

async function start(size: { width: number; height: number }, answer: (run: Run) => string | null = () => "Done.", notes = NOTES, platform: "linux" | "macos" = "linux") {
  const saved: { id: string; title: string; body: string; replies: unknown[] }[] = [];
  const removed: string[] = [];
  const runs: Run[] = [];
  const app = await open("./App.tsx", {
    platform,
    ...size,
    storage: { settings: JSON.stringify({ languages: ["en"], shortcut: "" }) },
    modules: {
      dictation: {
        "Notes.all": async () => notes,
        "Notes.save": async (note) => void saved.push(note as (typeof saved)[number]),
        "Notes.remove": async (id) => void removed.push(id as string),
        "Insert.allowed": async () => false,
        "Agents.installed": async () => [{ id: "claude", name: "Claude Code" }],
        "Agents.run": async (run) => {
          runs.push(run as unknown as Run);
          return answer(run as unknown as Run);
        },
      },
    },
  });
  return { app, saved, removed, runs };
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

test("lists the notes and finds one by its text", async () => {
  const { app } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  expect(app.shows("text:Buy oat milk")).toBe(true);
  expect(app.shows("text:Yesterday")).toBe(true);
  await app.type("label:Search notes", "release");
  expect(app.shows("text:Launch plan")).toBe(true);
  expect(app.shows("text:Buy oat milk")).toBe(false);
});

test("shows who said what, and keeps edits", async () => {
  const { app, saved } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  expect(app.shows("text:Let's ship on Friday.")).toBe(true);
  expect(app.shows("text:Others")).toBe(true);
  await app.press("text:My notes");
  await app.type("label:My notes", "Ask legal");
  await app.wait(600);
  expect(saved.at(-1)?.body).toBe("Ask legal");
});

test("gives a note to the agent and keeps the answer", async () => {
  const { app, saved, runs } = await start(WIDE, () => "Ship on **Friday**.");
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  await app.press("text:Summarize");
  await app.waitFor("label:Copy answer");
  expect(runs[0]?.agent).toBe("claude");
  expect(runs[0]?.prompt).toContain("[0:05] Others: I will write the release notes.");
  expect(runs[0]?.prompt.includes("oat milk")).toBe(false);
  expect(runs[0]?.files).toEqual([]);
  await app.wait(600);
  expect(saved.at(-1)?.replies.length).toBe(1);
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

test("speaks of macOS on macOS, and asks to be allowed to paste", async () => {
  const { app } = await start(WIDE, undefined, NOTES, "macos");
  await app.waitFor("text:Launch plan");
  await app.press("label:Settings");
  await app.waitFor("text:Allow…");
  expect(app.shows("text:Hark waits in the menu bar, ready for the shortcut.")).toBe(true);
});
