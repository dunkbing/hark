// Updates, from the app's GitHub releases (nsh.json `updater`). NSH's own
// window asks; an app the user cannot replace (a .deb, an AppImage) links to
// the download instead.
import { appInfo, effect, platform } from "nsh";
import { promptForUpdate } from "nsh/updater";
import { busy } from "./recorder";

const DAY = 86_400_000;

export const version = () => appInfo().version;

/** The releases hold Linux builds alone. */
export const UPDATES = platform.os === "linux";

export const checkForUpdate = () => promptForUpdate();

/** Looks at the start and once a day, never into a recording. */
export function followUpdates() {
  if (!UPDATES) return;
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
