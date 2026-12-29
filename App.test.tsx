import { expect, open, test } from "nsh/test";
import { BENEFIT } from "./src/store/license";
import { readableOn } from "./src/ui/accent";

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

async function start(size: { width: number; height: number }, answer: (run: Run) => string | null = () => "Done.", notes = NOTES, more: { platform?: "linux" | "macos"; license?: object; polar?: Record<string, object> } = {}) {
  const saved: { id: string; title: string; body: string; replies: unknown[] }[] = [];
  const removed: string[] = [];
  const runs: Run[] = [];
  const files: string[] = [];
  const app = await open("./App.tsx", {
    platform: more.platform ?? "linux",
    network: more.polar ?? {},
    ...size,
    storage: {
      settings: JSON.stringify({ languages: ["en"], shortcut: "" }),
      ...(more.license ? { license: JSON.stringify(more.license) } : {}),
    },
    modules: {
      dictation: {
        "Notes.all": async () => notes,
        "Notes.save": async (note) => void saved.push(note as (typeof saved)[number]),
        "Notes.remove": async (id) => void removed.push(id as string),
        "Insert.allowed": async () => false,
        // English is ready to use, but on a first run.
        "Models.state": async () => ({ installed: notes.length ? ["en-ru-uk"] : [], downloads: [] }),
        // A real run is resolved by the engine; the names stand for how it ends.
        "Recorder.transcribe": async (options) => {
          const { path } = options as unknown as { path: string };
          files.push(path);
          if (path.includes("broken")) throw new Error("The file is damaged.");
          const segments = path.includes("music") ? [] : [{ mine: true, start: 0, end: 2, text: "Welcome to the show." }];
          return { segments, text: "", language: "en", seconds: 2, interrupted: false };
        },
        "Agents.installed": async () => [{ id: "claude", name: "Claude Code" }],
        "Agents.run": async (run) => {
          runs.push(run as unknown as Run);
          return answer(run as unknown as Run);
        },
      },
    },
  });
  return { app, saved, removed, runs, files };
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
  const { app } = await start(WIDE, undefined, NOTES, { platform: "macos" });
  await app.waitFor("text:Launch plan");
  await app.press("label:Settings");
  await app.waitFor("text:Allow…");
  expect(app.shows("text:Hark waits in the menu bar, ready for the shortcut.")).toBe(true);
});

const LONG_AGO = NOW - 8 * 86_400_000;
const POLAR = "POST https://api.polar.sh/v1/customer-portal/license-keys";

test("counts the trial down, and keeps the notes after it", async () => {
  const during = await start(WIDE, undefined, NOTES, { license: { trial: NOW - 86_400_000 } });
  await during.app.waitFor("text:6 days left to try Hark");
  const { app } = await start(WIDE, undefined, NOTES, { license: { trial: LONG_AGO } });
  await app.waitFor("text:Trial over. Get a license");
  await app.press("text:Launch plan");
  expect(app.shows("text:Let's ship on Friday.")).toBe(true);
});

test("takes a license, and refuses one for something else", async () => {
  let benefit = "another-app";
  const { app } = await start(WIDE, undefined, NOTES, {
    license: { trial: LONG_AGO },
    polar: {
      [`${POLAR}/activate`]: (() => ({ body: { id: "act", license_key: { benefit_id: benefit } } })) as unknown as object,
      [`${POLAR}/deactivate`]: { status: 204 },
    },
  });
  await app.waitFor("text:Trial over. Get a license");
  await app.press("text:Trial over. Get a license");
  await app.type("label:License key", "HARK-1");
  await app.press("text:Activate");
  await app.waitFor("text:This is not a valid license key for Hark. Copy it again from your receipt.");
  expect(app.shows("text:Trial over. Get a license")).toBe(true);
  benefit = BENEFIT;
  await app.press("text:Activate");
  await app.waitFor("text:Thank you for buying Hark.");
  expect(app.shows("text:Trial over. Get a license")).toBe(false);
});

const LICENSE = { trial: LONG_AGO, license: { key: "HARK-1", activation: "act", checked: LONG_AGO } };

test("keeps a license offline, and drops a refunded one", async () => {
  const offline = await start(WIDE, undefined, NOTES, { license: LICENSE, polar: { [`${POLAR}/validate`]: { error: "offline" } } });
  await offline.app.waitFor("text:Launch plan");
  await offline.app.wait(200);
  expect(offline.app.shows("text:Trial over. Get a license")).toBe(false);
  const refunded = await start(WIDE, undefined, NOTES, {
    license: LICENSE,
    polar: { [`${POLAR}/validate`]: { status: 404, body: { error: "ResourceNotFound", detail: "Not found" } } },
  });
  await refunded.app.waitFor("text:Trial over. Get a license");
});

test("hides and shows the panes, and opens settings over the note", async () => {
  const { app } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  await app.press("label:Settings");
  await app.waitFor("text:Quick capture");
  expect(app.shows("text:Let's ship on Friday.")).toBe(true);
  expect(app.shows("text:Check for updates")).toBe(true);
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

test("writes on the system's accent in what reads on it", () => {
  expect(readableOn("#ffc600")).toBe("#000000");
  expect(readableOn("#007aff")).toBe("#ffffff");
});

test("corrects a line of the transcript, and removes a cleared one", async () => {
  const { app, saved } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.press("text:Launch plan");
  await app.clear("label:Said at 0:01");
  await app.type("label:Said at 0:01", "Let's ship on Monday.");
  await app.wait(600);
  const texts = () => (saved.at(-1) as unknown as { segments: { text: string }[] }).segments.map((s) => s.text);
  expect(texts()).toEqual(["Let's ship on Monday.", "I will write the release notes."]);
  await app.clear("label:Said at 0:05");
  // Leaving the line.
  await app.press("text:My notes");
  await app.wait(600);
  expect(texts()).toEqual(["Let's ship on Monday."]);
});

test("transcribes dropped files into notes of their own", async () => {
  const { app, saved, files } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.dropFiles("text:Press Record and talk.", ["file:///tmp/My%20show.mp4", "file:///tmp/two.mp3", "file:///tmp/photo.png"]);
  await app.waitFor("text:two");
  expect(files).toEqual(["/tmp/My show.mp4", "/tmp/two.mp3"]);
  expect(app.shows("text:My show")).toBe(true);
  expect(app.shows("text:Welcome to the show.")).toBe(true);
  expect(app.shows("text:Hark takes audio and video files only.")).toBe(true);
  await app.wait(600);
  expect(saved.map((n) => n.title).sort()).toEqual(["My show", "two"]);
});

test("a file without speech or that is damaged leaves no note", async () => {
  const { app, saved } = await start(WIDE);
  await app.waitFor("text:Launch plan");
  await app.dropFiles("text:Press Record and talk.", ["file:///tmp/music.mp3"]);
  await app.waitFor("text:No speech was heard in “music.mp3”.");
  await app.dropFiles("text:Launch plan", ["file:///tmp/broken.mp4"]);
  await app.waitFor("text:“broken.mp4”: The file is damaged.");
  await app.wait(600);
  expect(app.shows("text:music")).toBe(false);
  expect(app.shows("text:broken")).toBe(false);
  expect(saved.length).toBe(0);
});
