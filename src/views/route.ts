import { signal, windowSize } from "nsh";

/** Settings are open, in a dialog. */
export const inSettings = signal(false);

/** The list and the note are side by side; otherwise one at a time. */
export const wide = () => windowSize().width >= 760;
/** The agent has a column of its own; otherwise it is a tab of the note. */
export const roomy = () => windowSize().width >= 1080;
