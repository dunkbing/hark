import { Image, platform } from "nsh";
import { Symbols } from "dictation";
import bold from "../../icons/bold.svg";
import alert from "../../icons/circle-alert.svg";
import arrowLeft from "../../icons/arrow-left.svg";
import arrowUp from "../../icons/arrow-up.svg";
import check from "../../icons/check.svg";
import chevronDown from "../../icons/chevron-down.svg";
import coffee from "../../icons/coffee.svg";
import copy from "../../icons/copy.svg";
import cup from "../../icons/cup-soda.svg";
import download from "../../icons/download.svg";
import ellipsis from "../../icons/ellipsis.svg";
import fileDown from "../../icons/file-down.svg";
import fileText from "../../icons/file-text.svg";
import fileUp from "../../icons/file-up.svg";
import hash from "../../icons/hash.svg";
import heading from "../../icons/heading.svg";
import headphones from "../../icons/headphones.svg";
import heart from "../../icons/heart.svg";
import italic from "../../icons/italic.svg";
import list from "../../icons/list.svg";
import listChecks from "../../icons/list-checks.svg";
import mail from "../../icons/mail.svg";
import mic from "../../icons/mic.svg";
import notebook from "../../icons/notebook-pen.svg";
import panelLeft from "../../icons/panel-left.svg";
import panelRight from "../../icons/panel-right.svg";
import pause from "../../icons/pause.svg";
import play from "../../icons/play.svg";
import plus from "../../icons/plus.svg";
import search from "../../icons/search.svg";
import settings from "../../icons/settings.svg";
import sparkles from "../../icons/sparkles.svg";
import square from "../../icons/square.svg";
import terminal from "../../icons/terminal.svg";
import text from "../../icons/text.svg";
import trash from "../../icons/trash-2.svg";
import wand from "../../icons/wand-sparkles.svg";
import x from "../../icons/x.svg";

const ICONS = {
  alert, arrowLeft, arrowUp, bold, check, chevronDown, coffee, copy, cup, download, ellipsis, fileDown, fileText, fileUp, hash, heading, headphones, heart, italic, list, listChecks, mail,
  mic, notebook, panelLeft, panelRight, pause, play, plus, search, settings, sparkles, square, terminal, text, trash, wand, x,
};

export type IconName = keyof typeof ICONS;

/** The same icons among SF Symbols, for macOS. */
const SYMBOLS: Record<IconName, string> = {
  alert: "exclamationmark.circle",
  arrowLeft: "chevron.left",
  arrowUp: "arrow.up",
  bold: "bold",
  check: "checkmark",
  chevronDown: "chevron.down",
  coffee: "mug",
  copy: "doc.on.doc",
  cup: "cup.and.saucer",
  download: "arrow.down.circle",
  ellipsis: "ellipsis",
  fileDown: "square.and.arrow.up",
  fileText: "doc.text",
  fileUp: "waveform.badge.plus",
  hash: "number",
  heading: "textformat.size",
  headphones: "headphones",
  heart: "heart",
  italic: "italic",
  list: "list.bullet",
  listChecks: "checklist",
  mail: "envelope",
  mic: "mic.fill",
  notebook: "note.text",
  panelLeft: "sidebar.left",
  panelRight: "sidebar.right",
  pause: "pause.fill",
  play: "play.fill",
  plus: "square.and.pencil",
  search: "magnifyingglass",
  settings: "gearshape",
  sparkles: "sparkles",
  square: "stop.fill",
  terminal: "terminal",
  text: "text.alignleft",
  trash: "trash",
  wand: "wand.and.stars",
  x: "xmark",
};

const drawn = new Map<IconName, string | null>();

function symbol(name: IconName) {
  if (platform.os !== "macos") return null;
  if (!drawn.has(name)) drawn.set(name, Symbols.image(SYMBOLS[name]));
  return drawn.get(name) ?? null;
}

/** An icon, 16 pt or `small`; `class` gives its tint. SF Symbols on macOS, Lucide elsewhere. */
export function Icon(props: { name: IconName; small?: boolean; class?: string }) {
  // Symbols differ in width, so they come centred in a larger square that takes the same room.
  const size = () =>
    symbol(props.name) ? (props.small ? "size-4 -m-px" : "size-[22px] -m-[3px]") : props.small ? "size-3.5" : "size-4";
  return <Image src={symbol(props.name) ?? ICONS[props.name]} class={`${size()} shrink-0 ${props.class ?? "tint-foreground"}`} />;
}
