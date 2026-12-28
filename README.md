# Hark

A notes app that listens. Record a thought or a whole call, read it as it is said, and hand it to your own agent.

- **Recognized on your computer.** Speech goes to [tinyasr](https://github.com/dkaraush/tinyasr), not to a server. Only the language models are downloaded, once.
- **Both sides of a call.** The microphone and what the computer plays are transcribed apart, as *Me* and *Others*. No bot joins.
- **Your agent.** Claude Code, Codex, Gemini CLI, or any command that reads text and prints an answer. Ask about one note or all of them.
- **Quick capture.** Press Ctrl+Shift+Space in any app and talk; the text is pasted there and kept as a note.
- **Plain files.** One JSON file and one WAV per note in the app's data directory, and Markdown export.

Built with [Native Shell](https://nsh.dev): GTK widgets, a Rust core, no web view.

## Run it

Needs Rust, the [NSH CLI](https://nsh.dev) 0.11.1 and, on Debian or Ubuntu:

```bash
sudo apt install build-essential pkg-config libgtk-4-dev libadwaita-1-dev libasound2-dev libpulse-dev libwebkitgtk-6.0-dev libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev
```

```bash
nsh run --target linux
```

This is a development build: its unoptimized recognizer falls behind when two people talk. Package it for real use.

Check and test:

```bash
nsh check
```

```bash
nsh test
```

```bash
cargo test --manifest-path ext/dictation/Cargo.toml
```

Package:

```bash
nsh package --target linux
```

The app is then in `.nsh/out/Hark`, with an archive next to it.

## The shortcut

Press it to start and again to stop. To also **hold** it while you talk, Hark has to read the keyboard, which Linux allows members of the `input` group:

```bash
sudo usermod -aG input "$USER"
```

This lets every program you run read the keyboard. Without it Hark asks the desktop for the shortcut. If the desktop refuses, bind `Hark --toggle` (and `Hark --cancel`) in its keyboard settings.

On Wayland, pasting needs `wtype`, or `ydotool` on GNOME and KDE. Without them the text stays on the clipboard for you to paste. After pasting, text that was on the clipboard comes back; images and files do not.

## Agents and privacy

Hark starts the agent's command-line program with your existing sign-in, in an empty directory, with read-only permissions. A note is sent only when you ask, and then goes wherever that agent sends its data. For something that stays here, enter a local model as *My command*, for example `ollama run llama3.2`.

Tell people when you record them. In many places the law requires it.

## Layout

| | |
|---|---|
| `App.tsx` | Window, tray, keys |
| `src/store` | State: notes, recorder, agents, languages, settings |
| `src/views`, `src/ui` | Screens, and the controls they are made of ([design](DESIGN.md)) |
| `ext/dictation` | Rust: audio, recognition, files, agents, shortcut, pasting |

## Licence

GPL-3.0-or-later, because tinyasr and its models are. Icons are from [Lucide](https://lucide.dev) (ISC).
