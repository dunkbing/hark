// Vim's keys, for the Markdown source: what one key does to a text and a
// caret. It knows nothing of the editor that shows them.
// shortcut: no `.`, `/`, macros or named registers; add them when asked for.

export type Mode = "normal" | "insert" | "visual" | "line";

export interface Vim {
  mode: Mode;
  /** Digits typed so far. */
  count: string;
  /** `d`, `c` or `y`, waiting for a motion, with the count typed before it. */
  op: { key: string; count: number } | null;
  /** `g`, `f`, `F`, `t`, `T`, `r`, `i` or `a`, waiting for its second key. */
  wait: string | null;
  /** The other end of a visual selection. */
  anchor: number;
  /** The column `j` and `k` keep to. */
  column: number | null;
  register: { text: string; lines: boolean };
}

export interface Pressed {
  vim: Vim;
  /** Where the caret goes, in the text after `edit`. */
  at: number;
  edit?: { from: number; to: number; text: string };
  command?: "undo" | "redo";
  /** The lines an operator took, in the text before `edit`. */
  lines?: [number, number];
}

export const start = (): Vim => ({
  mode: "normal",
  count: "",
  op: null,
  wait: null,
  anchor: 0,
  column: null,
  register: { text: "", lines: false },
});

/** The register as other apps paste it: whole lines end with a line break. */
export const toClipboard = ({ text, lines }: Vim["register"]) => (lines ? `${text}\n` : text);
/** The register after the clipboard held `held`, which another app may have put there. */
export function fromClipboard(register: Vim["register"], held: string): Vim["register"] {
  const text = held.replace(/\r\n?/g, "\n");
  if (!text || text === toClipboard(register)) return register;
  return text.endsWith("\n") ? { text: text.slice(0, -1), lines: true } : { text, lines: false };
}
/** The key puts the register into the text. */
export const pastes = (vim: Vim, key: string) => (key === "p" || key === "P") && vim.mode === "normal" && !vim.wait && !vim.op;

// `lastIndexOf` takes -1 for 0, where the text may start with a line break.
const lineStart = (text: string, at: number) => (at ? text.lastIndexOf("\n", at - 1) + 1 : 0);
const lineEnd = (text: string, at: number) => {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
};
const firstWord = (text: string, at: number) => {
  const from = lineStart(text, at);
  const indent = text.slice(from, lineEnd(text, at)).search(/\S/);
  return indent < 0 ? from : from + indent;
};
/** In normal mode the caret is on a character, never after the last. */
export const onLine = (text: string, at: number) => {
  const from = lineStart(text, at);
  return Math.max(from, Math.min(at, lineEnd(text, at) - 1));
};

const kind = (c: string | undefined) => (c === undefined || /\s/.test(c) ? 0 : /[\p{L}\p{N}\p{M}_]/u.test(c) ? 1 : 2);

function nextWord(text: string, at: number) {
  const from = kind(text[at]);
  let i = at;
  while (i < text.length && from && kind(text[i]) === from) i++;
  while (i < text.length && !kind(text[i])) i++;
  return i;
}
function wordBack(text: string, at: number) {
  let i = at - 1;
  while (i > 0 && !kind(text[i])) i--;
  while (i > 0 && kind(text[i - 1]) === kind(text[i])) i--;
  return Math.max(0, i);
}
function wordEnd(text: string, at: number) {
  let i = at + 1;
  while (i < text.length && !kind(text[i])) i++;
  while (i + 1 < text.length && kind(text[i + 1]) === kind(text[i])) i++;
  return Math.min(i, Math.max(0, text.length - 1));
}

interface Motion {
  to: number;
  /** An operator takes the character it lands on, or whole lines. */
  takes?: "last" | "lines";
  column?: number;
}

function move(text: string, at: number, key: string, count: number | null, column: number | null): Motion | null {
  const n = count ?? 1;
  const times = (step: (at: number) => number) => {
    let to = at;
    for (let i = 0; i < n; i++) to = step(to);
    return to;
  };
  switch (key) {
    case "h":
      return { to: Math.max(lineStart(text, at), at - n) };
    case "l":
    case " ":
      return { to: Math.min(lineEnd(text, at), at + n) };
    case "j":
    case "k": {
      const keep = column ?? at - lineStart(text, at);
      let from = lineStart(text, at);
      for (let i = 0; i < n; i++) {
        if (key === "k") from = from ? lineStart(text, from - 1) : from;
        else if (lineEnd(text, from) < text.length) from = lineEnd(text, from) + 1;
      }
      return { to: Math.min(from + keep, lineEnd(text, from)), takes: "lines", column: keep };
    }
    case "w":
      return { to: times((i) => nextWord(text, i)) };
    case "b":
      return { to: times((i) => wordBack(text, i)) };
    case "e":
      return { to: times((i) => wordEnd(text, i)), takes: "last" };
    case "0":
      return { to: lineStart(text, at) };
    case "^":
      return { to: firstWord(text, at) };
    case "$":
      return { to: Math.max(lineStart(text, at), lineEnd(text, at) - 1), takes: "last", column: Infinity };
    case "G":
    case "gg": {
      const lines = text.split("\n");
      const line = Math.min(count ?? (key === "G" ? lines.length : 1), lines.length) - 1;
      return { to: firstWord(text, lines.slice(0, line).reduce((sum, l) => sum + l.length + 1, 0)), takes: "lines" };
    }
    case "}":
      return { to: times((i) => {
        const gap = text.slice(i).search(/[^\n]\n\s*\n/);
        return gap < 0 ? text.length : i + gap + 2;
      }) };
    case "{":
      return { to: times((i) => {
        const before = text.slice(0, i).trimEnd();
        const gap = before.lastIndexOf("\n\n");
        return gap < 0 ? 0 : gap + 1;
      }) };
    default:
      return null;
  }
}

/** `f`, `F`, `t` and `T`: to a character of the line, or just before it. */
function find(text: string, at: number, how: string, char: string, count: number): Motion | null {
  let to = at;
  for (let i = 0; i < count; i++) {
    const back = how === "F" || how === "T";
    to = back ? (to ? text.lastIndexOf(char, to - 1) : -1) : text.indexOf(char, to + 1);
    if (to < lineStart(text, at) || to >= lineEnd(text, at)) return null;
  }
  if (how === "t") return { to: to - 1, takes: "last" };
  if (how === "T") return { to: to + 1 };
  return how === "f" ? { to, takes: "last" } : { to };
}

/** `iw` and `aw`. */
function word(text: string, at: number, around: boolean): [number, number] {
  const same = kind(text[at]);
  let [from, to] = [at, at + 1];
  while (from > lineStart(text, at) && kind(text[from - 1]) === same) from--;
  while (to < lineEnd(text, at) && kind(text[to]) === same) to++;
  if (around) while (to < lineEnd(text, at) && !kind(text[to])) to++;
  return [from, to];
}

/** What the visual selection covers. */
export function selected(vim: Vim, text: string, at: number): [number, number] {
  const [from, to] = [Math.min(vim.anchor, at), Math.max(vim.anchor, at)];
  if (vim.mode === "line") return [lineStart(text, from), lineEnd(text, to)];
  return [from, Math.min(to + 1, text.length)];
}

/** `d`, `c` or `y` over a part of the text. */
function operate(vim: Vim, text: string, at: number, op: string, from: number, to: number, lines: boolean): Pressed {
  if (lines) [from, to] = [lineStart(text, from), lineEnd(text, to)];
  const register = { text: text.slice(from, to), lines };
  const whole = lines ? { lines: [from, to] as [number, number] } : {};
  const next: Vim = { ...vim, mode: op === "c" ? "insert" : "normal", register, column: null };
  if (op === "y") return { ...whole, vim: next, at: lines ? Math.min(at, from + (at - lineStart(text, at))) : from };
  if (op === "c") return { ...whole, vim: next, at: from, edit: { from, to, text: "" } };
  // The lines go with a line break: the one after them, or before the last.
  if (lines) {
    if (to < text.length) to++;
    else if (from > 0) from--;
  }
  const left = text.slice(0, from) + text.slice(to);
  const caret = Math.min(from, left.length);
  return { ...whole, vim: next, at: lines ? firstWord(left, caret) : onLine(left, caret), edit: { from, to, text: "" } };
}

/** What `key`, a character or `escape` and `ctrl+r`, does; `null` when it is not Vim's to take. */
export function press(before: Vim, text: string, at: number, key: string): Pressed | null {
  if (key === "escape") {
    const vim: Vim = { ...before, mode: "normal", count: "", op: null, wait: null, column: null };
    // Leaving insert mode steps back onto the last character typed.
    return { vim, at: before.mode === "insert" ? Math.max(lineStart(text, at), at - 1) : onLine(text, at) };
  }
  if (before.mode === "insert") return null;

  if (!before.wait && (/[1-9]/.test(key) || (key === "0" && before.count))) {
    return { vim: { ...before, count: before.count + key }, at };
  }
  const visual = before.mode !== "normal";
  const typed = before.count ? Number(before.count) : null;
  const count = before.op && before.op.count > 1 ? before.op.count * (typed ?? 1) : typed;
  const n = count ?? 1;
  // Whatever comes next, this command is over.
  const vim: Vim = { ...before, count: "", op: null, wait: null, column: null };
  const stay = (over: Partial<Vim> = {}): Pressed => ({ vim: { ...vim, ...over }, at });
  const waiting = (wait: string): Pressed => ({ vim: { ...before, wait }, at });
  const insertAt = (to: number, edit?: Pressed["edit"]): Pressed => ({ vim: { ...vim, mode: "insert" }, at: to, ...(edit ? { edit } : {}) });

  let motion: Motion | null = null;
  if (before.wait) {
    const wait = before.wait;
    // A named key is no character to look for or put.
    if (key.length > 1) return stay();
    if (wait === "g") motion = key === "g" ? move(text, at, "gg", count, null) : null;
    else if (wait === "r") {
      if (at + n > lineEnd(text, at)) return stay();
      return { vim, at: at + n - 1, edit: { from: at, to: at + n, text: key.repeat(n) } };
    } else if (wait === "i" || wait === "a") {
      if (key !== "w") return stay();
      const [from, to] = word(text, at, wait === "a");
      if (visual) return { vim: { ...vim, anchor: from }, at: to - 1 };
      return operate(vim, text, at, before.op?.key ?? "y", from, to, false);
    } else motion = find(text, at, wait, key, n);
    if (!motion) return stay();
  } else if ("fFtTg".includes(key)) return waiting(key);

  if (!motion && before.op) {
    if (key === before.op.key) {
      let end = at;
      for (let i = 1; i < n && lineEnd(text, end) < text.length; i++) end = lineEnd(text, end) + 1;
      return operate(vim, text, at, key, at, end, true);
    }
    if (key === "i" || key === "a") return waiting(key);
    // As Vim has it, `cw` leaves the space after the word.
    const cw = before.op.key === "c" && key === "w" && kind(text[at]) > 0;
    motion = move(text, cw ? at - 1 : at, cw ? "e" : key, count, null);
    // The last word of a line does not take the line break.
    if (motion && key === "w" && !cw && n === 1) motion = { to: Math.min(motion.to, Math.max(at, lineEnd(text, at))) };
    if (!motion) return stay();
  }
  motion ??= move(text, at, key, count, before.column);

  if (motion) {
    if (before.op) {
      const [from, to] = [Math.min(at, motion.to), Math.max(at, motion.to)];
      return operate(vim, text, at, before.op.key, from, motion.takes === "last" ? Math.min(to + 1, text.length) : to, motion.takes === "lines");
    }
    const column = motion.column ?? null;
    return { vim: { ...vim, column }, at: onLine(text, motion.to) };
  }

  if (visual) {
    const op = { d: "d", x: "d", c: "c", s: "c", y: "y" }[key];
    if (op) {
      const [from, to] = selected(before, text, at);
      return operate(vim, text, from, op, from, to, before.mode === "line");
    }
    if (key === "v" || key === "V") {
      const mode = key === "v" ? "visual" : "line";
      return stay({ mode: mode === before.mode ? "normal" : mode });
    }
    if (key === "o") return { vim: { ...vim, anchor: at }, at: before.anchor };
    if (key === "i" || key === "a") return waiting(key);
    return stay();
  }

  const end = lineEnd(text, at);
  switch (key) {
    case "d":
    case "c":
    case "y":
      return { vim: { ...before, op: { key, count: n }, count: "" }, at };
    case "r":
      return waiting(key);
    case "D":
    case "C":
      return operate(vim, text, at, key.toLowerCase(), at, end, false);
    case "Y":
    case "S":
      return press({ ...before, op: { key: key === "Y" ? "y" : "c", count: 1 } }, text, at, key === "Y" ? "y" : "c");
    case "x":
    case "s":
      return at === end && key === "x" ? stay() : operate(vim, text, at, key === "x" ? "d" : "c", at, Math.min(end, at + n), false);
    case "X": {
      const from = Math.max(lineStart(text, at), at - n);
      return from === at ? stay() : operate(vim, text, at, "d", from, at, false);
    }
    case "i":
      return insertAt(at);
    case "a":
      return insertAt(Math.min(end, at + 1));
    case "I":
      return insertAt(firstWord(text, at));
    case "A":
      return insertAt(end);
    case "o":
      return insertAt(end + 1, { from: end, to: end, text: "\n" });
    case "O": {
      const from = lineStart(text, at);
      return insertAt(from, { from, to: from, text: "\n" });
    }
    case "J": {
      if (end === text.length) return stay();
      const rest = text.slice(end + 1, lineEnd(text, end + 1));
      const skip = rest.length - rest.trimStart().length;
      return { vim, at: end, edit: { from: end, to: end + 1 + skip, text: rest.trim() ? " " : "" } };
    }
    case "p":
    case "P": {
      const { text: held, lines } = vim.register;
      if (!held) return stay();
      if (!lines) {
        const to = key === "p" ? Math.min(end, at + 1) : at;
        return { vim, at: to + held.length * n - 1, edit: { from: to, to, text: held.repeat(n) } };
      }
      const many = Array.from({ length: n }, () => held).join("\n");
      if (key === "p") return { vim, at: end + 1, edit: { from: end, to: end, text: `\n${many}` } };
      const from = lineStart(text, at);
      return { vim, at: from, edit: { from, to: from, text: `${many}\n` } };
    }
    case "v":
      return stay({ mode: "visual", anchor: at });
    case "V":
      return stay({ mode: "line", anchor: at });
    case "u":
      return { vim, at, command: "undo" };
    case "ctrl+r":
      return { vim, at, command: "redo" };
    default:
      return stay();
  }
}
