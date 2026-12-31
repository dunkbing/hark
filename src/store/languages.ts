// The languages the user speaks and the models behind them. One model may
// serve a few languages: adding a second one of them downloads nothing.
import { signal } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import { Models, type ModelsState } from "dictation";
import { change, settings } from "./settings";

export interface Language {
  code: string;
  /** In English. */
  name: string;
  /** Its model's id. */
  model: string;
  /** The size of its model. */
  bytes: number;
}

export const LANGUAGES: readonly Language[] = Models.catalog()
  .flatMap((m) => m.languages.map((l) => ({ ...l, model: m.id, bytes: m.bytes })))
  .sort((a, b) => a.name.localeCompare(b.name));

/** Its name in the language of the app. */
export const languageName = (code: string) => (byCode.has(code) ? t(`language.${code}` as TranslationKey) : code);

const byCode = new Map(LANGUAGES.map((l) => [l.code, l]));

const state = signal<() => ModelsState>(() => ({ installed: [], downloads: [] }));

export async function loadModels() {
  const live: (() => ModelsState) | ModelsState = await Models.state();
  // A test's stand-in is a plain value.
  state.set(typeof live === "function" ? live : () => live);
}

const installed = (model: string) => state()().installed.includes(model);

/** The user's languages whose models are here: what a recording can use. */
export const ready = () => settings().languages.filter((code) => installed(byCode.get(code)?.model ?? ""));

export const isMine = (l: Language) => settings().languages.includes(l.code) && installed(l.model);

/** The languages being added: others may share the model that downloads. */
const adding = signal<string[]>([]);

/** How far a language's download is, from 0 to 1, or `null` without one. */
export function progress(l: Language) {
  if (!adding().includes(l.code)) return null;
  const download = state()().downloads.find((d) => d.id === l.model);
  return download ? (download.total ? download.received / download.total : 0) : null;
}

/** What adding a language downloads, in bytes. */
export const downloadSize = (l: Language) =>
  installed(l.model) ? 0 : l.bytes + (state()().installed.length ? 0 : Models.supportBytes());

export async function addLanguage(l: Language) {
  if (!installed(l.model)) {
    if (state()().downloads.some((d) => d.id === l.model)) return;
    adding.set([...adding(), l.code]);
    try {
      if (!(await Models.download(l.model))) return;
    } finally {
      adding.set(adding().filter((code) => code !== l.code));
    }
  }
  if (!settings().languages.includes(l.code)) change({ languages: [...settings().languages, l.code] });
}

export const cancelDownload = (l: Language) => Models.cancel(l.model);

export async function removeLanguage(l: Language) {
  const languages = settings().languages.filter((code) => code !== l.code);
  change({ languages, language: settings().language === l.code ? "auto" : settings().language });
  // The model stays while another of the user's languages needs it.
  if (!languages.some((code) => byCode.get(code)?.model === l.model)) await Models.remove(l.model);
}

/** `38 MB`. */
export const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;
