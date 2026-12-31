# Design

TinyScribe is a notes app that listens. The words are the interface; everything else stays quiet.

- **One accent, one alarm.** Greys are the system's, and so is the accent (`primary`): the user's own, from the system's settings. It fills a control and never colours text, as it may be yellow. Red (`record`) appears only while recording, and on the microphone of the button that starts it.
- **Colour in small spots.** The icons of the agent's tasks and of the ways to donate have a system colour each. Their buttons and words stay grey; toolbar icons too.
- **No cards.** Panes are divided by one-pixel lines and space. Shadows belong to things that float: menus, dialogs, notices.
- **Type.** Titles 24 semibold, reading text 15/24, controls 13, details 12. Times and counts use tabular figures.
- **Controls** are 32 high; the record button is 40 and the only pill.
- **Colour comes from `theme.json`** (light and dark). Screens in `src/views` never name a colour; they use the controls in `src/ui`.
- **A note is one Markdown text.** Speech is written into it, a line for each turn: `- **[00:18] Others:** Agreed.` It is edited as formatted text or, with the # button, as the Markdown itself.
- **Widths.** From 1080: list, note, agent. From 760: list and note, with the agent as a tab. Under that, one at a time. The list and the agent can be hidden.
- **Icons** are SF Symbols on macOS, Segoe Fluent Icons on Windows (MDL2 on Windows 10) and Lucide elsewhere, always through `Icon`.
- **Keyboard.** Everything can be done without the mouse. Shortcuts live in `src/ui/keys.ts`, which the menus, tooltips and Settings show.
- **Words.** Say what a control does. An error says what happened and what to do next. They live in `locales/`, in English, Vietnamese and Japanese beside each other; a new one needs all three.
- **The website** says what the app does. When a feature changes, change `website/build.ts` in the same commit; version, languages and screenshots it takes from here.
- **Motion** only confirms a change of state, takes 150 ms, and stops when the system asks for less.
