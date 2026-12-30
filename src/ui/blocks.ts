// A formatted note as the lines Vim moves over, one for each paragraph,
// heading or list item, and Vim's changes to them. Works on the document as
// JSON, in place; it knows nothing of the editor that shows it.
import type { RichNodeJSON as Node } from "nsh/base";

/** One textblock of the document. */
export interface Block {
  node: Node;
  /** What it is in, from the document inwards. */
  path: Node[];
  /** Where its text starts, as a position of the document. */
  pos: number;
  /** Where its text starts, among all the lines. */
  at: number;
  text: string;
}

const TEXT = ["paragraph", "heading", "codeBlock", "detailsSummary"];
const isItem = (n: Node | undefined) => n?.type === "listItem" || n?.type === "taskItem";
const isList = (n: Node | undefined) => n?.type === "bulletList" || n?.type === "orderedList" || n?.type === "taskList";
const isCell = (n: Node | undefined) => n?.type === "tableCell" || n?.type === "tableHeader";
const inside = (n: Node) => (n.content ??= []);

// All but text takes one place.
const plain = (n: Node) => (n.content ?? []).map((c) => c.text ?? (c.type === "hardBreak" ? "\n" : "\uFFFC")).join("");

export function size(n: Node): number {
  if (n.text !== undefined) return n.text.length;
  if (TEXT.includes(n.type)) return plain(n).length + 2;
  return n.content ? n.content.reduce((sum, c) => sum + size(c), 2) : 1;
}

export function blocks(doc: Node): Block[] {
  const out: Block[] = [];
  let at = 0;
  const walk = (parent: Node, path: Node[], start: number) => {
    let pos = start;
    for (const node of parent.content ?? []) {
      if (TEXT.includes(node.type)) {
        const text = plain(node);
        out.push({ node, path, pos: pos + 1, at, text });
        at += text.length + 1;
      } else walk(node, [...path, node], pos + 1);
      pos += size(node);
    }
  };
  walk(doc, [doc], 0);
  return out;
}

export const textOf = (all: Block[]) => all.map((b) => b.text).join("\n");
const blockAt = (all: Block[], at: number) => all.findLast((b) => b.at <= at) ?? all[0]!;
export function toPosition(all: Block[], at: number) {
  const b = blockAt(all, at);
  return b.pos + Math.min(at - b.at, b.text.length);
}
export function toOffset(all: Block[], pos: number) {
  const b = all.findLast((b) => b.pos <= pos) ?? all[0]!;
  return b.at + Math.max(0, Math.min(pos - b.pos, b.text.length));
}

function slice(n: Node, from: number, to: number): Node[] {
  let at = 0;
  return (n.content ?? []).flatMap((c) => {
    const start = at;
    at += size(c);
    if (c.text === undefined) return start >= from && start < to ? [c] : [];
    const text = c.text.slice(Math.max(0, from - start), Math.max(0, to - start));
    return text ? [{ ...c, text }] : [];
  });
}
const words = (text: string): Node[] => (text ? [{ type: "text", text }] : []);
/** Code holds text without marks. */
const fill = (n: Node, content: Node[]) => void (n.content = n.type === "codeBlock" ? words(plain({ type: "", content })) : content);

function remove({ node, path }: Block) {
  const parent = path.at(-1)!;
  if (isCell(parent) && inside(parent).length === 1) return void (node.content = []);
  inside(parent).splice(inside(parent).indexOf(node), 1);
  for (let i = path.length - 1; i > 0; i--) {
    const [at, up] = [path[i]!, path[i - 1]!];
    const first = inside(at)[0];
    if (isItem(at) && first && first.type !== "paragraph") {
      // The items inside it move out to its place, or it stays, empty.
      if (first.type !== up.type) return void inside(at).unshift({ type: "paragraph" });
      inside(at).shift();
      inside(up).splice(inside(up).indexOf(at), 0, ...inside(first));
    }
    if (inside(at).length) return;
    inside(up).splice(inside(up).indexOf(at), 1);
  }
  if (!inside(path[0]!).length) path[0]!.content = [{ type: "paragraph" }];
}

type Place = Pick<Block, "node" | "path">;
const item = (type: string, node: Node): Node => ({ type, ...(type === "taskItem" ? { attrs: { checked: false } } : {}), content: [node] });

/** A new line beside `by`: an item in a list, else a paragraph. */
function line(by: Place, content: Node[], after: boolean): Place {
  const node: Node = { type: "paragraph", content };
  const parent = by.path.at(-1)!;
  const list = by.path.at(-2);
  if (isItem(parent) && list && inside(parent)[0] === by.node) {
    const next = inside(parent)[1];
    if (after && next && isList(next)) {
      const made = item(inside(next)[0]?.type ?? parent.type, node);
      inside(next).unshift(made);
      return { node, path: [...by.path, next, made] };
    }
    if (!after || !next) {
      const made = item(parent.type, node);
      inside(list).splice(inside(list).indexOf(parent) + (after ? 1 : 0), 0, made);
      return { node, path: [...by.path.slice(0, -1), made] };
    }
  }
  inside(parent).splice(inside(parent).indexOf(by.node) + (after ? 1 : 0), 0, node);
  return { node, path: by.path };
}

/**
 * Puts `text` in place of `from..to` of the lines. Within one textblock it
 * gives the range for the editor to do it, which keeps the marks; else it
 * changes `doc`, which `all` is of, and gives null.
 */
export function replace(all: Block[], from: number, to: number, text: string) {
  const [a, b] = [blockAt(all, from), blockAt(all, to)];
  const [i, j] = [all.indexOf(a), all.indexOf(b)];
  const [start, end] = [from - a.at, to - b.at];
  if (a === b && (!text.includes("\n") || a.node.type === "codeBlock")) return { from: a.pos + start, to: a.pos + end };
  // From the last: what is inside an item goes before the item does.
  const drop = (some: Block[]) => some.reverse().forEach(remove);
  const head = slice(a.node, 0, start);
  const tail = slice(b.node, end, b.text.length);
  const parts = text.split("\n");
  if (!text && !start && !end) drop(all.slice(i, j));
  else if (!text && !end && a.text[start - 1] === "\n") {
    fill(a.node, slice(a.node, 0, start - 1));
    drop(all.slice(i + 1, j));
  } else if (parts.length > 1 && a === b && !start) {
    for (const part of parts.slice(0, -1)) line(a, words(part), false);
    fill(a.node, [...words(parts.at(-1)!), ...tail]);
  } else {
    drop(all.slice(i + 1, j + 1));
    if (parts.length === 1) fill(a.node, [...head, ...words(text), ...tail]);
    else {
      fill(a.node, [...head, ...words(parts[0]!)]);
      let by: Place = a;
      parts.slice(1).forEach((part, k) => (by = line(by, k === parts.length - 2 ? [...words(part), ...tail] : words(part), true)));
    }
  }
  return null;
}

/** The lines `from..to` are on, as blocks of their own; null within a block of code. */
export function take(all: Block[], from: number, to: number): Node[] | null {
  const some = all.slice(all.indexOf(blockAt(all, from)), all.indexOf(blockAt(all, to)) + 1);
  if (some[0]!.at < from && some[0]!.text.includes("\n")) return null;
  if (some.at(-1)!.at + some.at(-1)!.text.length > to) return null;
  const out: Node[] = [];
  // shortcut: items inside items are taken as if side by side; keep their depth if it is missed.
  for (const { node, path } of some) {
    const [parent, list] = [path.at(-1), path.at(-2)];
    if (!isItem(parent) || !list || parent!.content?.[0] !== node) out.push(node);
    else {
      const last = out.at(-1);
      const one = { ...parent!, content: [node] };
      if (last?.type === list.type) inside(last).push(one);
      else out.push({ ...list, content: [one] });
    }
  }
  return JSON.parse(JSON.stringify(out)) as Node[];
}

/** Puts whole blocks beside the line at `at`: items join a list like theirs, all else parts it. */
export function put(all: Block[], at: number, nodes: Node[], after: boolean) {
  const { node, path } = blockAt(all, at);
  const [parent, list, up] = [path.at(-1)!, path.at(-2), path.at(-3)];
  if (!isItem(parent) || !list || !up) return void inside(parent).splice(inside(parent).indexOf(node) + (after ? 1 : 0), 0, ...nodes);
  const index = inside(list).indexOf(parent) + (after ? 1 : 0);
  if (nodes.length === 1 && nodes[0]!.type === list.type) return void inside(list).splice(index, 0, ...inside(nodes[0]!));
  const halves = [inside(list).slice(0, index), inside(list).slice(index)].map((content) => (content.length ? [{ ...list, content }] : []));
  inside(up).splice(inside(up).indexOf(list), 1, ...halves[0]!, ...nodes, ...halves[1]!);
}

/** The step from one document to another: the blocks that differ, for one undo. */
export function step(before: Node, after: Node) {
  const [old, now] = [before, after].map((d) => (d.content ?? []).map((n) => JSON.stringify(n))) as [string[], string[]];
  let same = 0;
  while (same < Math.min(old.length, now.length) && old[same] === now[same]) same++;
  let end = 0;
  while (end < Math.min(old.length, now.length) - same && old.at(-1 - end) === now.at(-1 - end)) end++;
  const total = (nodes: Node[]) => nodes.reduce((sum, n) => sum + size(n), 0);
  const from = total(inside(before).slice(0, same));
  return { stepType: "replace", from, to: from + total(inside(before).slice(same, old.length - end)), slice: { content: inside(after).slice(same, now.length - end) } };
}
