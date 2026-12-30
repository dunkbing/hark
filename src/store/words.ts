// The user's names and terms, one a line: a term to listen for, or
// `what is heard = what to write`.

const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

// With spaces around it, as a term may hold a `=` itself.
const pair = (line: string) => line.match(/^(.+?)\s+=\s+(.+)$/);

export const terms = (text: string) => lines(text).filter((line) => !pair(line));

// Scripts written without spaces have no edges of words to look for.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

const key = (heard: string) => heard.toLowerCase().replace(/\s+/g, " ");

function pattern(heard: string) {
  const text = heard.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&").replace(/\s+/g, "\\s+");
  const edge = (at: string) => (UNSPACED.test(at) ? "" : "[\\p{L}\\p{M}\\p{N}]");
  const [before, after] = [edge(heard[0]!), edge(heard.at(-1)!)];
  return `${before && `(?<!${before})`}${text}${after && `(?!${after})`}`;
}

/** What replaces words as the lines of `text` say, whatever their case. */
export function replacer(text: string): (said: string) => string {
  const pairs = new Map(lines(text).flatMap((line) => {
    const [, heard, written] = pair(line) ?? [];
    return heard && written ? [[key(heard), written] as const] : [];
  }));
  if (!pairs.size) return (said) => said;
  // At once, so that nothing written is replaced again; the longest first.
  const heard = [...pairs.keys()].sort((a, b) => b.length - a.length);
  const all = new RegExp(heard.map(pattern).join("|"), "giu");
  return (said) => said.replace(all, (match) => pairs.get(key(match)) ?? match);
}
