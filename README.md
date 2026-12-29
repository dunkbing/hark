# Hark

A notes app that listens. Record a thought or a whole call, read it as it is said, and hand it to your own agent.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dark.png">
  <img src="docs/light.png" alt="A transcribed call in Hark, with the agent's summary beside it">
</picture>

- **Private.** Speech is recognized on your computer, in 94 languages.
- **Both sides of a call.** Your microphone and the computer's audio, kept apart.
- **Your agent.** Claude Code, Codex, Gemini CLI or any command. Notes are sent only when you ask.
- **Quick capture.** Press Ctrl+Shift+Space (⌃⇧Space) in any app, talk, and the text is pasted there.
- **Audio and video files.** Drop in MP3, M4A, WAV, MP4, MKV and more to get a transcript.
- **Plain files.** Notes stay on your disk and export as Markdown or PDF.

<img src="docs/narrow.png" alt="Hark in a narrow window" width="280">

## Install (beta)

Linux x86_64 with GTK 4.14 or later, such as Ubuntu 24.04. This one keeps itself up to date:

```bash
curl -fsSL https://github.com/dunkbing/hark/releases/latest/download/install.sh | sh
```

There is also a .deb and an AppImage in [Releases](https://github.com/dunkbing/hark/releases); these tell you about a new version, and you download it yourself.

## Build

Needs Rust and the [Native Shell](https://nsh.dev) CLI.

**macOS** 14.6 or later:

```bash
nsh package --target macos --sign "Apple Development" --run
```

**Linux**, with GTK 4:

```bash
nsh package --target linux && .nsh/out/Hark/Hark
```

## Good to know

- macOS asks before Hark may hear the microphone, hear the computer's audio, or paste (Accessibility).
- On Linux, if the shortcut does not work, bind `Hark --toggle` in your desktop's keyboard settings.
- Pasting on Wayland needs `wtype` or `ydotool`.
- Tell people when you record them.

## License

Everything is free for a week from your first recording. After that a [license](https://buy.polar.sh/polar_cl_HNwJo0sOoiUDURUySf1j3gkb5rnSaxzZD9mhQ3oeCTK), one payment for up to 3 computers, keeps long recordings and computer audio, and covers use at work.

The source is open to read and build for yourself, not to change or pass on: [PolyForm Strict 1.0.0](LICENSE). Recognition by [tinyasr](https://github.com/dkaraush/tinyasr) (Apache-2.0). Icons by [Lucide](https://lucide.dev) (ISC).
