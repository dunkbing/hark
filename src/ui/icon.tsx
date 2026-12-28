import { Image } from "nsh";
import alert from "../../icons/circle-alert.svg";
import arrowLeft from "../../icons/arrow-left.svg";
import arrowUp from "../../icons/arrow-up.svg";
import check from "../../icons/check.svg";
import chevronDown from "../../icons/chevron-down.svg";
import copy from "../../icons/copy.svg";
import download from "../../icons/download.svg";
import ellipsis from "../../icons/ellipsis.svg";
import fileDown from "../../icons/file-down.svg";
import headphones from "../../icons/headphones.svg";
import listChecks from "../../icons/list-checks.svg";
import mail from "../../icons/mail.svg";
import mic from "../../icons/mic.svg";
import notebook from "../../icons/notebook-pen.svg";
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
  alert, arrowLeft, arrowUp, check, chevronDown, copy, download, ellipsis, fileDown, headphones, listChecks, mail,
  mic, notebook, pause, play, plus, search, settings, sparkles, square, terminal, text, trash, wand, x,
};

export type IconName = keyof typeof ICONS;

/** A Lucide icon; `class` gives its tint and, when it is not 16 pt, its size. */
export function Icon(props: { name: IconName; class?: string }) {
  return <Image src={ICONS[props.name]} class={`size-4 shrink-0 ${props.class ?? "tint-foreground"}`} />;
}
