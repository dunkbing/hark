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

## Install

- **Mac** (Apple silicon, macOS 14.6+): [download](https://tinyscribe.dunkbing.dev)
- **Windows** (10 or later): [download](https://github.com/dunkbing/tinyscribe/releases/latest/download/TinyScribe-setup.exe). It is not signed yet: choose More info, then Run anyway.
- **Linux** (x86_64, GTK 4.14+): `curl -fsSL https://github.com/dunkbing/tinyscribe/releases/latest/download/install.sh | sh`. Pasting on Wayland needs `wtype` or `ydotool`.

## Build

With Rust and [Native Shell](https://nsh.dev): `nsh package --target macos --sign - --run`, or `linux` or `windows` without `--sign -`.

## License

Free, under [PolyForm Strict 1.0.0](LICENSE): read the source and build it for yourself. Donate through [GitHub Sponsors](https://github.com/sponsors/dunkbing), [Ko-fi](https://ko-fi.com/dunkbing) or [Buy Me a Coffee](https://buymeacoffee.com/dangbinh48a). Made with [tinyasr](https://github.com/dkaraush/tinyasr) and [others](licenses.txt).
