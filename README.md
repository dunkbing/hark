# TinyScribe

Notes that listen. Record a call or a thought, read it as it is said, and hand it to your own AI agent.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dark.png">
  <img src="docs/light.png" alt="A transcribed call in TinyScribe, with the agent's summary beside it">
</picture>

- Turns speech into text on your computer, in 94 languages
- Hears both sides of a call, with no bot in the meeting
- Types what you say in any app: Ctrl+Shift+Space
- Transcribes audio, video and YouTube links
- Works with Claude Code, Codex, Gemini CLI or any command
- Lets agents in your terminal hear audio and video files
- Speaks English, Vietnamese and Japanese

## Install

- **Mac** (Apple silicon, macOS 14.6+): [download](https://tinyscribe.dunkbing.dev)
- **Windows** (10 or later): [Microsoft Store](https://apps.microsoft.com/detail/9NV70X8D1P7X)
- **Linux** (x86_64, GTK 4.14+): `curl -fsSL https://github.com/dunkbing/tinyscribe/releases/latest/download/install.sh | sh`. Pasting on Wayland needs `wtype` or `ydotool`.

## For agents

Turn on *Let agents use TinyScribe* in the settings, then send Claude Code, Codex or Gemini CLI a recording. They run:

```
tinyscribe video.mp4       # what is said, with times, in the language it hears
tinyscribe notes budget    # finds your notes; `tinyscribe note ID` prints one
```

## Build

With Rust and [Native Shell](https://nsh.dev): `scripts/build-cli.sh`, then `nsh package --target macos --sign - --run`, or `linux` or `windows` without `--sign -`.

## License

Free, under [PolyForm Strict 1.0.0](LICENSE): read the source and build it for yourself. Donate through [GitHub Sponsors](https://github.com/sponsors/dunkbing), [Ko-fi](https://ko-fi.com/dunkbing) or [Buy Me a Coffee](https://buymeacoffee.com/dangbinh48a). Made with [tinyasr](https://github.com/dkaraush/tinyasr).
