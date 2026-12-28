# Hark

A notes app that listens. Record a thought or a whole call, read it as it is said, and hand it to your own agent.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dark.png">
  <img src="docs/light.png" alt="A transcribed call in Hark, with the agent's summary beside it">
</picture>

- **Private.** Speech is recognized on your computer, in 94 languages.
- **Both sides of a call.** Your microphone and the computer's audio, kept apart.
- **Your agent.** Claude Code, Codex, Gemini CLI or any command. Notes are sent only when you ask.
- **Quick capture.** Press Ctrl+Shift+Space in any app, talk, and the text is pasted there.
- **Plain files.** Notes stay on your disk and export as Markdown.

<img src="docs/narrow.png" alt="Hark in a narrow window" width="280">

## Build

Linux only for now. Needs Rust, GTK 4 and the [Native Shell](https://nsh.dev) CLI.

```bash
nsh package --target linux
```

```bash
.nsh/out/Hark/Hark
```

## Good to know

- If the shortcut does not work, bind `Hark --toggle` in your desktop's keyboard settings.
- Pasting on Wayland needs `wtype` or `ydotool`.
- Tell people when you record them.

## License

GPL-3.0-or-later, as is [tinyasr](https://github.com/dkaraush/tinyasr), which does the recognition. Icons by [Lucide](https://lucide.dev) (ISC).
