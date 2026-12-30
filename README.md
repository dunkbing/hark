# TinyScribe

A notes app that listens. Record a thought or a whole call, read it as it is said, and hand it to your own agent.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dark.png">
  <img src="docs/light.png" alt="A transcribed call in TinyScribe, with the agent's summary beside it">
</picture>

- **Private.** Speech becomes text on your computer, in 94 languages.
- **Both sides of a call.** Your microphone and the computer's audio, kept apart.
- **One Markdown note.** What was said and what you write, together. Formatted or source editing, Vim keys, shortcuts for everything.
- **Your agent.** Claude Code, Codex, Gemini CLI or any command, only when you ask.
- **Any app.** Press Ctrl+Shift+Space, talk, and the text is pasted where you are.
- **Files and YouTube too.** Drop in audio or video, or paste a link if you have [yt-dlp](https://github.com/yt-dlp/yt-dlp). Export Markdown or PDF.

## Install

**macOS** 14.6 or later, Apple silicon: [download from tinyscribe.dunkbing.dev](https://tinyscribe.dunkbing.dev).

**Windows** 10 (1809) or later, x86_64, from 0.1.0-beta.5 on: `TinyScribe-setup.exe` from the [latest release](https://github.com/dunkbing/tinyscribe/releases/latest). It is not signed yet, so Windows warns first: choose More info, then Run anyway.

**Linux** x86_64 with GTK 4.14 or later:

```bash
curl -fsSL https://github.com/dunkbing/tinyscribe/releases/latest/download/install.sh | sh
```

If the shortcut does not work there, bind `TinyScribe --toggle` in your desktop's keyboard settings. Pasting on Wayland needs `wtype` or `ydotool`.

## Build

With Rust and the [Native Shell](https://nsh.dev) CLI:

```bash
nsh package --target macos --sign "Apple Development" --run
nsh package --target linux && .nsh/out/TinyScribe/TinyScribe
nsh package --target windows --run
```

## License

TinyScribe is free. If it helps you, you can [sponsor it](https://github.com/sponsors/dunkbing), support it on [Ko-fi](https://ko-fi.com/dunkbing) or [buy me a coffee](https://buymeacoffee.com/dangbinh48a). The source is open to read and build for yourself: [PolyForm Strict 1.0.0](LICENSE). Made with [tinyasr](https://github.com/dkaraush/tinyasr) and [others](licenses.txt).
