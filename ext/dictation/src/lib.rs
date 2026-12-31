//! TinyScribe's engine, imported from `dictation` in TSX: it records and
//! recognizes speech, keeps the languages' models and the notes, runs the
//! user's agents, hears the global hotkey and types into other apps.

mod agents;
#[doc(hidden)]
pub mod cli;
mod copied;
#[cfg(windows)]
mod glyph;
mod hotkey;
mod insert;
mod media;
mod mic;
mod models;
mod notes;
mod pdf;
mod recognizer;
mod resample;
#[cfg(target_os = "macos")]
mod symbol;
#[cfg(target_os = "macos")]
mod tap;
mod tool;
mod video;
mod wave;

use std::{path::PathBuf, sync::Mutex, time::Duration};

use nsh_core::prelude::*;
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc::unbounded_channel;

use mic::Input;
use models::{CATALOG, Store};
use recognizer::{Control, Request, Source, Speaker, Update};

/// What the nshm exports to TSX.
#[native_module("dictation")]
fn native(registry: &mut Registry) {
    registry
        .module::<Recorder>()
        .module::<Notes>()
        .module::<Agents>()
        .module::<Videos>()
        .module::<Models>()
        .module::<Hotkey>()
        .module::<Insert>()
        .module::<Symbols>()
        .module::<Install>();
}

/// Where a recording is.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PropEnum)]
pub enum Phase {
    /// Nothing is recorded.
    #[default]
    Idle,
    /// The microphone is opening.
    Starting,
    /// The microphone is on.
    Recording,
    /// The microphone is off; the last words are being settled.
    Finishing,
    /// A file is being transcribed.
    Reading,
}

/// Something one speaker said, uninterrupted.
#[derive(Debug, Clone, Default, PartialEq, JsObject, Serialize, Deserialize)]
pub struct Segment {
    /// Heard through the microphone; otherwise from the computer.
    pub mine: bool,
    /// Seconds from the start of the recording.
    pub start: f64,
    /// Seconds from the start of the recording.
    pub end: f64,
    /// What was said.
    pub text: String,
}

impl From<recognizer::Segment> for Segment {
    fn from(s: recognizer::Segment) -> Self {
        Self {
            mine: s.speaker == Speaker::Me,
            start: f64::from(s.start),
            end: f64::from(s.end),
            text: s.text,
        }
    }
}

/// The running recording.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct RecordingState {
    /// Where it is.
    pub phase: Phase,
    /// What will not change until the end.
    pub settled: Vec<Segment>,
    /// The newest words, which may still change.
    pub open: Vec<Segment>,
    /// The language's code, once known.
    pub language: Option<String>,
    /// How much of a file is done, from 0 to 1; `null` when that is not known.
    pub progress: Option<f64>,
}

/// What to record.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct RecordingOptions {
    /// The languages it may be: one, or several to detect among.
    pub languages: Vec<String>,
    /// The microphone's id; the system's default one without it.
    pub microphone: Option<String>,
    /// Record what the computer plays too: the others in a call.
    pub computer: bool,
    /// Names and terms to listen for.
    pub vocabulary: Vec<String>,
    /// The note the sound is kept with; not kept without it.
    pub keep_for: Option<String>,
    /// How many seconds into that note's sound the recording goes on.
    pub offset: f64,
    /// Keystrokes that cancel it from any app; other apps do not get them
    /// while it runs. Without effect where the app may not read the keyboard.
    pub cancel_keys: Vec<String>,
}

/// An audio or video file to transcribe.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct FileOptions {
    /// Its path.
    pub path: String,
    /// The languages it may be: one, or several to detect among.
    pub languages: Vec<String>,
    /// Names and terms to listen for.
    pub vocabulary: Vec<String>,
    /// The note the sound is kept with; not kept without it.
    pub keep_for: Option<String>,
}

/// A finished recording.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Transcript {
    /// What was said, by whom and when; empty when nothing was.
    pub segments: Vec<Segment>,
    /// The same as one text in paragraphs.
    pub text: String,
    /// The language's code.
    pub language: String,
    /// How long the recording is.
    pub seconds: f64,
    /// A microphone went away before the end.
    pub interrupted: bool,
}

/// A microphone.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Microphone {
    /// Its id, for `RecordingOptions.microphone`.
    pub id: String,
    /// Its name.
    pub name: String,
}

/// The running recording's level, apart from its state: it changes many
/// times a second.
#[derive(Default)]
struct Level(f64);

static CURRENT: Mutex<Option<Control>> = Mutex::new(None);

fn directory() -> Result<PathBuf, String> {
    data_dir().ok_or_else(|| "The app has no data directory.".into())
}

fn store() -> Result<Store, String> {
    Ok(Store::new(&directory()?))
}

/// Runs a request to its end, showing how it goes in `RecordingState`.
async fn run(
    request: Request,
    first: Phase,
    cancel_keys: Vec<String>,
) -> Result<Option<Transcript>, String> {
    let control = Control::default();
    {
        let mut current = CURRENT.lock().unwrap();
        if current.is_some() {
            return Err("A recording is already running.".into());
        }
        *current = Some(control.clone());
    }
    let state = global::<RecordingState>();
    let level = global::<Level>();
    state.set(RecordingState {
        phase: first,
        ..Default::default()
    });
    let (send, mut updates) = unbounded_channel();
    // Dropped with the recording, however it ends: the keys are other apps' too.
    let keys = blocking({
        let control = control.clone();
        move || {
            let keys: Vec<&str> = cancel_keys.iter().map(String::as_str).collect();
            (!keys.is_empty()).then(|| {
                hotkey::hear(&keys, move |_| {
                    control.cancel();
                    false
                })
            })
        }
    });
    recognizer::start(request, control, move |update| {
        let _ = send.send(update);
    });
    let segments = |all: Vec<recognizer::Segment>| all.into_iter().map(Segment::from).collect();
    let mut result = Err("The recognizer stopped.".to_owned());
    while let Some(update) = updates.recv().await {
        match update {
            Update::Recording => state.update(|s| s.phase = Phase::Recording),
            Update::Language(code) => state.update(|s| s.language = Some(code)),
            Update::Level(value) => level.set(Level(f64::from(value))),
            Update::Settled(all) => state.update(|s| s.settled = segments(all)),
            Update::Open(all) => state.update(|s| s.open = segments(all)),
            Update::Progress(done) => state.update(|s| s.progress = done.map(f64::from)),
            Update::Finishing => state.update(|s| s.phase = Phase::Finishing),
            Update::Done(done) => result = done,
        }
    }
    drop(keys.await);
    *CURRENT.lock().unwrap() = None;
    level.set(Level(0.0));
    state.set(RecordingState::default());
    Ok(result?.map(|t| Transcript {
        segments: segments(t.segments),
        text: t.text,
        language: t.language,
        seconds: t.seconds,
        interrupted: t.interrupted,
    }))
}

/// Speech to text, on this device.
#[module]
pub struct Recorder;

#[module]
impl Recorder {
    /// The running recording, as it changes.
    pub fn state(_cx: &mut ModuleCx) -> Signal<RecordingState> {
        global::<RecordingState>()
    }

    /// How loud it is, from 0 to 1.
    pub fn level(_cx: &mut ModuleCx) -> Memo<f64> {
        let level = global::<Level>();
        nsh_core::element::create_root(move || computed(move || level.with(|l| l.0))).1
    }

    /// Records until `stop()`; resolves with the transcript, or `null` when
    /// cancelled.
    pub async fn start(options: RecordingOptions) -> Result<Option<Transcript>, String> {
        let mut inputs = vec![(Speaker::Me, Input::Microphone(options.microphone))];
        if options.computer {
            inputs.push((Speaker::Others, Input::Computer));
        }
        let keep = match &options.keep_for {
            Some(id) => Some((notes::Notes::new(&directory()?).sound(id)?, options.offset)),
            None => None,
        };
        let request = Request {
            long: recognizer::LONG,
            keep,
            store: store()?,
            source: Source::Inputs(inputs),
            languages: options.languages,
            vocabulary: options.vocabulary,
        };
        run(request, Phase::Starting, options.cancel_keys).await
    }

    /// Transcribes an audio or video file; resolves with the transcript, or
    /// `null` when cancelled.
    pub async fn transcribe(options: FileOptions) -> Result<Option<Transcript>, String> {
        let keep = match &options.keep_for {
            Some(id) => Some((notes::Notes::new(&directory()?).sound(id)?, 0.0)),
            None => None,
        };
        let request = Request {
            long: recognizer::LONG,
            keep,
            store: store()?,
            source: Source::File(options.path.into()),
            languages: options.languages,
            vocabulary: options.vocabulary,
        };
        run(request, Phase::Reading, Vec::new()).await
    }

    /// Ends the recording and settles the text; `start()` then resolves.
    pub fn stop() {
        if let Some(control) = &*CURRENT.lock().unwrap() {
            control.stop();
        }
    }

    /// Drops the recording; `start()` resolves with `null`.
    pub fn cancel() {
        if let Some(control) = &*CURRENT.lock().unwrap() {
            control.cancel();
        }
    }

    /// The microphones connected now.
    pub async fn microphones() -> Result<Vec<Microphone>, String> {
        let devices = blocking(mic::microphones)
            .await
            .map_err(|e| e.to_string())??;
        Ok(devices
            .into_iter()
            .map(|(id, name)| Microphone { id, name })
            .collect())
    }

    /// Whether what the computer plays can be recorded here.
    pub async fn can_hear_computer() -> Result<bool, String> {
        blocking(mic::can_hear_computer)
            .await
            .map_err(|e| e.to_string())
    }
}

/// Something an agent wrote about a note.
#[derive(Debug, Clone, Default, PartialEq, JsObject, Serialize, Deserialize)]
pub struct Reply {
    /// Its id.
    pub id: String,
    /// The agent's name.
    pub agent: String,
    /// What was asked, shortly: "Summarize".
    pub title: String,
    /// What it wrote, in Markdown.
    pub text: String,
    /// When, in milliseconds since the epoch.
    pub at: f64,
}

/// A note: what was said, what the user wrote, what agents made of it.
#[derive(Debug, Clone, Default, PartialEq, JsObject, Serialize, Deserialize)]
#[serde(default)]
pub struct Note {
    /// Its id.
    pub id: String,
    /// Its title; empty until the user or the app gives one.
    pub title: String,
    /// When it was made, in milliseconds since the epoch.
    pub created: f64,
    /// What the user wrote.
    pub body: String,
    /// What was said.
    pub segments: Vec<Segment>,
    /// How much was recorded.
    pub seconds: f64,
    /// The language's code; empty without a recording.
    pub language: String,
    /// What agents wrote, oldest first.
    pub replies: Vec<Reply>,
}

/// The notes on this device.
#[module]
pub struct Notes;

#[module]
impl Notes {
    /// Takes over what the app kept when it was named Hark, under another id.
    /// Before anything else, settings included, is read.
    pub async fn carry_over() -> Result<(), String> {
        let dir = directory()?;
        // Not for a build made to try something, which has an id of its own.
        if dir.file_name() != Some("io.github.dunkbing.TinyScribe".as_ref()) {
            return Ok(());
        }
        let old = dir.with_file_name("io.github.dunkbing.Hark");
        blocking(move || notes::carry_over(&old, &dir))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("Not everything from Hark could be brought over: {e}"))
    }

    /// Every note, in no order.
    pub async fn all() -> Result<Vec<Note>, String> {
        let dir = directory()?;
        blocking(move || notes::Notes::new(&dir).all())
            .await
            .map_err(|e| e.to_string())?
    }

    /// Writes a note.
    pub async fn save(note: Note) -> Result<(), String> {
        notes::Notes::new(&directory()?).save(&note.id, &note)
    }

    /// The path of a note's sound, or `null` when none was kept.
    pub async fn sound(id: String) -> Result<Option<String>, String> {
        let path = notes::Notes::new(&directory()?).sound(&id)?;
        Ok(path.exists().then(|| path.to_string_lossy().into_owned()))
    }

    /// Writes a note's Markdown to `path` as a PDF; `language` is the code of
    /// the language it is in.
    pub async fn write_pdf(
        path: String,
        title: String,
        markdown: String,
        language: String,
    ) -> Result<(), String> {
        blocking(move || pdf::write(path.as_ref(), &title, &markdown, &language))
            .await
            .map_err(|e| e.to_string())?
    }

    /// Deletes a note's sound.
    pub async fn remove_sound(id: String) -> Result<(), String> {
        notes::Notes::new(&directory()?).remove_sound(&id)
    }

    /// Deletes a note and its sound.
    pub async fn remove(id: String) -> Result<(), String> {
        notes::Notes::new(&directory()?).remove(&id)
    }
}

/// An agent on this computer.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Agent {
    /// Its id, for `Agents.run`.
    pub id: String,
    /// Its name.
    pub name: String,
}

/// What to run.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct AgentRun {
    /// The caller's id for the run, for `Agents.cancel`.
    pub id: String,
    /// The agent's id, or `"custom"` for `command`.
    pub agent: String,
    /// The shell command of a custom agent: it reads the prompt on standard
    /// input and writes its answer on standard output.
    pub command: String,
    /// What to do, and on what.
    pub prompt: String,
    /// Files the agent finds in the directory it starts in.
    pub files: Vec<AgentFile>,
}

/// A file for an agent to read.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct AgentFile {
    /// Its name, without a path.
    pub name: String,
    /// What is in it.
    pub text: String,
}

/// The user's own agents.
#[module]
pub struct Agents;

#[module]
impl Agents {
    /// The agents installed on this computer.
    pub async fn installed() -> Result<Vec<Agent>, String> {
        let found = blocking(agents::installed)
            .await
            .map_err(|e| e.to_string())?;
        Ok(found
            .into_iter()
            .map(|k| Agent {
                id: k.id.into(),
                name: k.name.into(),
            })
            .collect())
    }

    /// Runs an agent, handing its answer so far to `onText` as it grows;
    /// resolves with the whole, or `null` when cancelled.
    pub async fn run(
        run: AgentRun,
        #[args(text)] on_text: Callback<String>,
    ) -> Result<Option<String>, String> {
        let dir = directory()?.join("agent");
        let (send, mut texts) = unbounded_channel();
        let task = blocking(move || {
            let dir = agents::Workspace::new(&dir, &run.id)?;
            for file in &run.files {
                dir.write(&file.name, &file.text)?;
            }
            agents::run(
                &run.id,
                &run.agent,
                &run.command,
                run.prompt,
                dir.path(),
                |text| {
                    let _ = send.send(text.to_owned());
                },
            )
        });
        while let Some(mut text) = texts.recv().await {
            // Only the newest: it holds the earlier ones.
            while let Ok(newer) = texts.try_recv() {
                text = newer;
            }
            on_text.post(text);
            timer(Duration::from_millis(50)).await;
        }
        task.await.map_err(|e| e.to_string())?
    }

    /// Ends a run.
    pub fn cancel(id: String) {
        agents::cancel(&id);
    }
}

/// The sound of a video, on this computer for now.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Video {
    /// Where it is, until `Videos.clear`.
    pub path: String,
    /// The video's title.
    pub title: String,
}

/// Videos on the web, fetched with the user's own yt-dlp, one at a time.
#[module]
pub struct Videos;

#[module]
impl Videos {
    /// Whether yt-dlp is installed on this computer.
    pub async fn available() -> Result<bool, String> {
        blocking(video::available).await.map_err(|e| e.to_string())
    }

    /// Fetches a video's sound, telling `onProgress` how much is done, from
    /// 0 to 1; resolves with it, or `null` when cancelled.
    pub async fn fetch(
        url: String,
        #[args(done)] on_progress: Callback<f64>,
    ) -> Result<Option<Video>, String> {
        let dir = directory()?.join("video");
        let (send, mut progress) = unbounded_channel();
        let task = blocking(move || {
            video::fetch(&url, &dir, |done| {
                let _ = send.send(done);
            })
        });
        while let Some(mut done) = progress.recv().await {
            while let Ok(newer) = progress.try_recv() {
                done = newer;
            }
            on_progress.post(done);
            timer(Duration::from_millis(100)).await;
        }
        let fetched = task.await.map_err(|e| e.to_string())??;
        Ok(fetched.map(|f| Video {
            path: f.path.to_string_lossy().into_owned(),
            title: f.title,
        }))
    }

    /// Ends the fetch under way.
    pub fn cancel() {
        video::cancel();
    }

    /// Deletes what was fetched.
    pub async fn clear() -> Result<(), String> {
        let dir = directory()?.join("video");
        blocking(move || video::clear(&dir))
            .await
            .map_err(|e| e.to_string())
    }
}

/// A language a model recognizes.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Language {
    /// Its code.
    pub code: String,
    /// Its English name.
    pub name: String,
}

/// A model: one download, for one or a few languages.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Model {
    /// Its id.
    pub id: String,
    /// What it recognizes.
    pub languages: Vec<Language>,
    /// The size of its download.
    pub bytes: f64,
}

/// A download under way.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Download {
    /// The model's id.
    pub id: String,
    /// Bytes received.
    pub received: f64,
    /// Bytes in all.
    pub total: f64,
}

/// The models on this device.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ModelsState {
    /// The ids of those ready to use.
    pub installed: Vec<String>,
    /// Those on their way.
    pub downloads: Vec<Download>,
}

/// The languages' models.
#[module]
pub struct Models;

#[module]
impl Models {
    /// Every model there is.
    pub fn catalog() -> Vec<Model> {
        CATALOG
            .models
            .iter()
            .map(|m| Model {
                id: m.id.clone(),
                languages: m
                    .languages
                    .iter()
                    .map(|l| Language {
                        code: l.code.clone(),
                        name: l.name.clone(),
                    })
                    .collect(),
                bytes: m.bytes() as f64,
            })
            .collect()
    }

    /// Bytes the first model downloads besides its own.
    pub fn support_bytes() -> f64 {
        CATALOG.support_bytes() as f64
    }

    /// What is on this device, as it changes.
    pub async fn state() -> Signal<ModelsState> {
        let state = global::<ModelsState>();
        // Without a data directory nothing is installed, as in `nsh test`.
        let _ = refresh(state);
        state
    }

    /// Downloads a model; resolves with `false` when cancelled.
    pub async fn download(id: String) -> Result<bool, String> {
        let state = global::<ModelsState>();
        let store = store()?;
        let (send, mut progress) = unbounded_channel();
        state.update(|s| {
            s.downloads.push(Download {
                id: id.clone(),
                ..Default::default()
            })
        });
        let task = blocking({
            let id = id.clone();
            move || {
                let mut last = 0;
                store.download(&id, |received, total| {
                    // A step of a percent at a time.
                    if received == 0 || received == total || received - last > total / 100 {
                        last = received;
                        let _ = send.send((received, total));
                    }
                })
            }
        });
        while let Some((received, total)) = progress.recv().await {
            state.update(|s| {
                if let Some(d) = s.downloads.iter_mut().find(|d| d.id == id) {
                    (d.received, d.total) = (received as f64, total as f64);
                }
            });
        }
        let result = task.await.map_err(|e| e.to_string()).and_then(|r| r);
        state.update(|s| s.downloads.retain(|d| d.id != id));
        refresh(state)?;
        match result {
            Ok(()) => Ok(true),
            Err(e) if e == models::CANCELLED => Ok(false),
            Err(e) => Err(e),
        }
    }

    /// Cancels a model's download.
    pub fn cancel(id: String) {
        models::cancel(&id);
    }

    /// Deletes a model from this device.
    pub async fn remove(id: String) -> Result<(), String> {
        store()?.remove(&id)?;
        refresh(global::<ModelsState>())
    }
}

fn refresh(state: Signal<ModelsState>) -> Result<(), String> {
    let installed = store()?.installed();
    state.update(|s| s.installed = installed);
    Ok(())
}

/// The global hotkey with press and release, where the system lets the app
/// read the keyboard.
#[module]
pub struct Hotkey;

#[module]
impl Hotkey {
    /// Calls `listener` with `true` when `keystroke` is pressed and `false`
    /// when it is released, in any app. Resolves when `stop()` or another
    /// `listen()` of the same `name` ends it; rejects where the app may not read the keyboard.
    pub async fn listen(
        name: String,
        keystroke: String,
        #[args(pressed)] listener: Callback<bool>,
    ) -> Result<(), String> {
        let mut events = blocking(move || hotkey::listen(&name, &keystroke))
            .await
            .map_err(|e| e.to_string())??;
        while let Some(pressed) = events.recv().await {
            listener.post(pressed);
        }
        Ok(())
    }

    /// Stops listening for the hotkey `name`.
    pub fn stop(name: String) {
        hotkey::stop(&name);
    }
}

/// Text into other apps.
#[module]
pub struct Insert;

#[module]
impl Insert {
    /// Pastes `text` into the focused app and restores the clipboard;
    /// `withShift` sends Ctrl+Shift+V, which terminals take outside macOS.
    /// When it rejects, `text` is on the clipboard.
    pub async fn paste(text: String, with_shift: bool) -> Result<(), String> {
        blocking(move || insert::paste(&text, with_shift))
            .await
            .map_err(|e| e.to_string())?
    }

    /// Whether the app may use the keyboard in other apps, to paste and to
    /// hear a held hotkey; `ask` has macOS ask the user when it may not.
    pub async fn allowed(ask: bool) -> Result<bool, String> {
        blocking(move || insert::allowed(ask))
            .await
            .map_err(|e| e.to_string())
    }

    /// Puts `text` on the clipboard.
    pub async fn copy(text: String) -> Result<(), String> {
        blocking(move || insert::copy(&text))
            .await
            .map_err(|e| e.to_string())?
    }
}

/// How the app was installed.
#[module]
pub struct Install;

#[module]
impl Install {
    /// Whether it is from the Microsoft Store, which updates it itself.
    pub fn from_store() -> bool {
        // Windows keeps every Store app in this folder.
        cfg!(windows)
            && std::env::current_exe()
                .is_ok_and(|exe| exe.components().any(|c| c.as_os_str() == "WindowsApps"))
    }

    /// Adds the `tinyscribe` command and tells the user's agents about it, or
    /// takes both away.
    pub async fn command(on: bool) -> Result<(), String> {
        blocking(move || if on { tool::add() } else { tool::remove() })
            .await
            .map_err(|e| e.to_string())?
    }
}

/// The system's own icons.
#[module]
pub struct Symbols;

#[module]
impl Symbols {
    /// The icon `name` as an image source to tint: an SF Symbol on macOS, the
    /// codes of a glyph on Windows. `null` where the system has none.
    pub fn image(name: String) -> Option<String> {
        #[cfg(target_os = "macos")]
        return symbol::image(&name);
        #[cfg(windows)]
        return glyph::image(&name);
        #[cfg(not(any(target_os = "macos", windows)))]
        {
            let _ = name;
            None
        }
    }
}
