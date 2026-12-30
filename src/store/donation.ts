// Asking for a donation: seldom, and only someone the app has served a while.
import { signal } from "nsh";
import { notes } from "./notes";
import { change, settings } from "./settings";

const DAY = 86_400_000;
const RECORDINGS = 10;
const SINCE = 14 * DAY;
const PAUSE = 90 * DAY;

/** The card that asks is shown. */
export const asking = signal(false);

/** Asks, if it is time to. Called once a recording is written down. */
export function mayAsk() {
  const { askedToDonate: asked } = settings();
  const now = Date.now();
  if (asked === "never" || now - asked < PAUSE) return;
  const recorded = notes().filter((note) => note.seconds > 0);
  if (recorded.length < RECORDINGS || !recorded.some((note) => now - note.created >= SINCE)) return;
  change({ askedToDonate: now });
  asking.set(true);
}

export function neverAsk() {
  change({ askedToDonate: "never" });
  asking.set(false);
}
