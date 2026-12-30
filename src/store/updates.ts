// Updates, from the app's latest GitHub release (nsh.json `updater`). NSH's own
// window asks; an app the user cannot replace (a .deb, an AppImage, one run
// from the disk image) links to the download instead.
import { Install } from "dictation";
import { appInfo, effect } from "nsh";
import { promptForUpdate } from "nsh/updater";
import { busy } from "./recorder";

const DAY = 86_400_000;

export const version = () => appInfo().version;

/** The Microsoft Store updates its own copy, and keeps it from opening at login. */
export const fromStore = Install.fromStore();

export const checkForUpdate = () => promptForUpdate();

/** Looks at the start and once a day, never into a recording. */
export function followUpdates() {
  if (fromStore) return;
  let due = true;
  const look = () => {
    if (!due || busy()) return;
    due = false;
    void promptForUpdate({ quiet: true });
  };
  effect(look);
  setInterval(() => {
    due = true;
    look();
  }, DAY);
}
