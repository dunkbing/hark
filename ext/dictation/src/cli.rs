//! `tinyscribe`, the command that writes down what is said in a file and reads
//! the user's notes, for agents and scripts. It uses the app's languages, names
//! and terms.

use std::{
    ffi::{OsStr, OsString},
    io::Write,
    path::{Path, PathBuf},
    process::ExitCode,
    sync::mpsc::channel,
};

use serde::Deserialize;

use crate::{
    Note,
    models::{CATALOG, Store},
    notes::Notes,
    recognizer::{self, Control, Request, Segment, Source, Update},
    video,
};

const ID: &str = "io.github.dunkbing.TinyScribe";

const HELP: &str = "\
Writes down what is said in audio and video, on this computer, and reads the
notes and transcripts kept in TinyScribe.

  tinyscribe [--language CODE] FILE...   Transcribes files. A link to a video
                                         works too, with yt-dlp installed.
  tinyscribe notes [WORDS...]            Lists the notes, newest first; with
                                         words, those that contain all of them.
  tinyscribe note ID                     Prints a note as Markdown.

  -l, --language CODE  The language spoken, such as en, vi or ja. Without it,
                       it is detected. A language that is not on this computer
                       yet is downloaded once (about 40 MB).
  -h, --help           Shows this help.
  -V, --version        Shows the version.

Each line of a transcript starts with its time, and is printed as soon as it is
recognized: [01:26] I will write the release notes.
Reads MP4, MOV, MKV, WebM, MP3, M4A, WAV, FLAC, OGG, Opus and more.
";

/// Notes listed at once.
const LISTED: usize = 50;

#[derive(Debug, PartialEq)]
enum Command {
    Print(String),
    Notes(Vec<String>),
    Note(String),
    Transcribe {
        files: Vec<OsString>,
        language: Option<String>,
    },
}

fn parse(args: impl IntoIterator<Item = OsString>) -> Result<Command, String> {
    let mut args = args.into_iter();
    let (mut files, mut language, mut options) = (Vec::new(), None, true);
    while let Some(arg) = args.next() {
        match arg.to_str() {
            Some("notes") if options && files.is_empty() => {
                let words = args.map(|w| w.to_string_lossy().to_lowercase());
                return Ok(Command::Notes(words.collect()));
            }
            Some("note") if options && files.is_empty() => {
                let id = args
                    .next()
                    .ok_or("Name the note by its id, from tinyscribe notes.")?;
                return Ok(Command::Note(id.to_string_lossy().into_owned()));
            }
            Some("-h" | "--help") if options => return Ok(Command::Print(HELP.into())),
            Some("-V" | "--version") if options => {
                return Ok(Command::Print(format!("tinyscribe {}\n", version())));
            }
            Some("-l" | "--language") if options => {
                let code = args.next().ok_or("--language needs a code, such as en.")?;
                language = Some(code.to_string_lossy().into_owned());
            }
            Some("--") if options => options = false,
            Some(other) if options && other.starts_with('-') => {
                return Err(format!("Unknown option {other}. See tinyscribe --help."));
            }
            _ => files.push(arg),
        }
    }
    if files.is_empty() {
        return Err("Name a file to transcribe. See tinyscribe --help.".into());
    }
    Ok(Command::Transcribe { files, language })
}

/// The app's.
fn version() -> &'static str {
    let config = include_str!("../../../nsh.json");
    let (_, rest) = config.split_once("\"version\": \"").unwrap_or_default();
    rest.split('"').next().unwrap_or_default()
}

/// Where the app keeps its data. A copy from the Microsoft Store has a folder of its own.
fn data_dir() -> Result<PathBuf, String> {
    let env = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty());
    let home = std::env::home_dir().ok_or("There is no home folder.")?;
    let usual = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else if cfg!(windows) {
        env("APPDATA").map_or_else(|| home.join("AppData/Roaming"), PathBuf::from)
    } else {
        env("XDG_DATA_HOME").map_or_else(|| home.join(".local/share"), PathBuf::from)
    }
    .join(ID);
    let stored = std::fs::read_dir(home.join("AppData/Local/Packages"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("dunkbing.TinyScribe_")
        })
        .map(|e| e.path().join("LocalCache/Roaming").join(ID))
        .find(|dir| !Store::new(dir).installed().is_empty());
    Ok(stored.unwrap_or(usual))
}

/// What the command takes from the app's settings (`src/store/settings.ts`).
#[derive(Deserialize, Default)]
#[serde(default)]
struct Settings {
    languages: Vec<String>,
    vocabulary: String,
}

impl Settings {
    fn read(data: &Path) -> Self {
        #[derive(Deserialize)]
        struct Storage {
            settings: String,
        }
        std::fs::read(data.join("storage.json"))
            .ok()
            .and_then(|text| serde_json::from_slice::<Storage>(&text).ok())
            .and_then(|storage| serde_json::from_str(&storage.settings).ok())
            .unwrap_or_default()
    }

    /// Without the replacements, `heard = written`, which are the app's.
    fn terms(&self) -> Vec<String> {
        self.vocabulary
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && !line.contains(" = "))
            .map(str::to_owned)
            .collect()
    }
}

/// Has the model of the language `asked` for, or heard in the file, ready.
fn language(
    store: &Store,
    settings: &Settings,
    file: &Path,
    asked: Option<&str>,
) -> Result<String, String> {
    let code = match asked {
        // As the catalog writes it: `uz-Cyrl`.
        Some(asked) => CATALOG
            .models
            .iter()
            .flat_map(|m| &m.languages)
            .map(|l| &l.code)
            .find(|code| code.eq_ignore_ascii_case(asked))
            .cloned()
            .ok_or_else(|| format!("TinyScribe does not know the language {asked:?}."))?,
        None => {
            store.download_support()?;
            recognizer::language_of(store, file, &settings.languages)?
        }
    };
    let model = CATALOG
        .for_language(&code)
        .ok_or_else(|| format!("TinyScribe does not know the language {code:?}."))?;
    if !store.installed().contains(&model.id) {
        eprintln!("Downloading the language {code}…");
        store.download(&model.id, |_, _| {})?;
    }
    eprintln!("Language: {code}");
    Ok(code)
}

fn clock(seconds: u64) -> String {
    let (h, m, s) = (seconds / 3600, seconds / 60 % 60, seconds % 60);
    let hours = if h > 0 {
        format!("{h}:")
    } else {
        String::new()
    };
    format!("{hours}{m:02}:{s:02}")
}

/// `[01:26] I will write the release notes.`
fn lines<'a>(segments: impl IntoIterator<Item = (f32, &'a str)>) -> String {
    segments
        .into_iter()
        .map(|(start, text)| format!("[{}] {}\n", clock(start as u64), text.trim()))
        .collect()
}

fn print(text: &str) {
    let mut out = std::io::stdout();
    // Whoever reads it may stop early.
    if out
        .write_all(text.as_bytes())
        .and_then(|()| out.flush())
        .is_err()
    {
        std::process::exit(0);
    }
}

fn transcribe(request: Request) -> Result<(), String> {
    let (send, updates) = channel();
    recognizer::start(request, Control::default(), move |update| {
        let _ = send.send(update);
    });
    let mut printed = 0;
    let mut show = |segments: &[Segment]| {
        let new = segments.get(printed..).unwrap_or_default();
        print(&lines(new.iter().map(|s| (s.start, &*s.text))));
        printed = printed.max(segments.len());
    };
    for update in updates {
        match update {
            // The last one may still grow.
            Update::Settled(all) => show(&all[..all.len().saturating_sub(1)]),
            Update::Done(done) => {
                let all = done?.ok_or("Cancelled.")?.segments;
                if all.is_empty() {
                    return Err("No speech was heard.".into());
                }
                show(&all);
                return Ok(());
            }
            _ => {}
        }
    }
    Err("The recognizer stopped.".into())
}

/// Transcribes a file, or the video a link leads to.
fn write_down(
    data: &Path,
    settings: &Settings,
    file: &OsStr,
    asked: Option<&str>,
    named: bool,
) -> Result<(), String> {
    let link = file.to_str().filter(|f| f.contains("://"));
    let dir = std::env::temp_dir().join(format!("tinyscribe-{}", std::process::id()));
    let (path, title) = match link {
        Some(link) => {
            let video = video::fetch(link, &dir, |_| {})?.ok_or("Cancelled.")?;
            (video.path, Some(video.title))
        }
        None => (PathBuf::from(file), None),
    };
    let result = (|| {
        if !path.is_file() {
            return Err("There is no such file.".into());
        }
        let store = Store::new(data);
        let language = language(&store, settings, &path, asked)?;
        if let Some(title) = title.or_else(|| named.then(|| file.to_string_lossy().into_owned())) {
            print(&format!("# {title}\n"));
        }
        transcribe(Request {
            store,
            source: Source::File(path),
            languages: vec![language],
            vocabulary: settings.terms(),
            keep: None,
            // A time for each sentence.
            long: 0,
        })
    })();
    if link.is_some() {
        video::clear(&dir);
    }
    result
}

/// `2026-12-30 08:20`, in UTC, from milliseconds since the epoch.
fn date(created: f64) -> String {
    let minutes = (created / 60_000.0) as i64;
    let (days, minutes) = (minutes.div_euclid(1440), minutes.rem_euclid(1440));
    // Days to a date, with years that start in March: a leap day comes last.
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let day = days.rem_euclid(146_097);
    let year = (day - day / 1460 + day / 36_524 - day / 146_096) / 365;
    let day = day - (365 * year + year / 4 - year / 100);
    let month = (5 * day + 2) / 153;
    let day = day - (153 * month + 2) / 5 + 1;
    let month = if month < 10 { month + 3 } else { month - 9 };
    let year = year + era * 400 + i64::from(month <= 2);
    let (hour, minute) = (minutes / 60, minutes % 60);
    format!("{year}-{month:02}-{day:02} {hour:02}:{minute:02}")
}

fn title(note: &Note) -> &str {
    let first = || note.body.lines().find(|l| !l.trim().is_empty());
    match note.title.trim() {
        "" => first().unwrap_or("Untitled"),
        title => title,
    }
}

/// The text, and what was said in a note of an old version, which kept it apart.
fn text(note: &Note) -> String {
    let said = lines(note.segments.iter().map(|s| (s.start as f32, &*s.text)));
    format!("{}\n\n{said}", note.body.trim()).trim().to_owned()
}

fn list(mut notes: Vec<Note>, words: &[String]) -> String {
    notes.retain(|note| {
        let all = format!("{}\n{}", note.title, text(note)).to_lowercase();
        words.iter().all(|w| all.contains(w))
    });
    notes.sort_by(|a, b| b.created.total_cmp(&a.created));
    let mut out: String = notes
        .iter()
        .take(LISTED)
        .map(|note| {
            let recorded = match note.seconds as u64 {
                0 => String::new(),
                seconds => format!("  ({})", clock(seconds)),
            };
            let (date, title) = (date(note.created), title(note));
            format!("{}  {date} UTC  {title}{recorded}\n", note.id)
        })
        .collect();
    if notes.len() > LISTED {
        out += &format!(
            "{} older ones are not shown. Name words to find.\n",
            notes.len() - LISTED
        );
    }
    out
}

fn run() -> Result<bool, String> {
    let command = parse(std::env::args_os().skip(1))?;
    let data = data_dir()?;
    let notes = || Notes::new(&data).all::<Note>();
    match command {
        Command::Print(text) => print(&text),
        Command::Notes(words) => match &*list(notes()?, &words) {
            "" => return Err("No note was found.".into()),
            found => print(found),
        },
        Command::Note(id) => {
            let all = notes()?;
            let note = all
                .iter()
                .find(|n| n.id == id)
                .ok_or("There is no note with this id. See tinyscribe notes.")?;
            let (title, date) = (title(note), date(note.created));
            print(&format!("# {title}\n\n{date} UTC\n\n{}\n", text(note)));
        }
        Command::Transcribe { files, language } => {
            let settings = Settings::read(&data);
            let mut whole = true;
            for file in &files {
                let asked = language.as_deref();
                if let Err(e) = write_down(&data, &settings, file, asked, files.len() > 1) {
                    eprintln!("{}: {e}", file.to_string_lossy());
                    whole = false;
                }
            }
            return Ok(whole);
        }
    }
    Ok(true)
}

pub fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(all: &[&str]) -> Result<Command, String> {
        parse(all.iter().map(|a| (*a).into()))
    }

    #[test]
    fn reads_its_arguments() {
        let both = args(&["a b.mp4", "-l", "vi", "--", "-c.wav", "notes"]);
        let files = vec!["a b.mp4".into(), "-c.wav".into(), "notes".into()];
        let language = Some("vi".into());
        assert_eq!(both, Ok(Command::Transcribe { files, language }));
        assert_eq!(
            args(&["notes", "Sam"]),
            Ok(Command::Notes(vec!["sam".into()]))
        );
        assert_eq!(args(&["note", "1-a"]), Ok(Command::Note("1-a".into())));
        assert!(args(&[]).is_err());
        assert!(args(&["--loud", "a.mp4"]).is_err());
        assert!(args(&["a.mp4", "-l"]).is_err());
        assert!(matches!(args(&["-V"]), Ok(Command::Print(v)) if v.contains('.')));
    }

    #[test]
    fn writes_a_line_for_each_segment() {
        assert_eq!(
            lines([(86.9, " One."), (3725.0, "Two.")]),
            "[01:26] One.\n[1:02:05] Two.\n"
        );
    }

    #[test]
    fn writes_dates() {
        assert_eq!(date(0.0), "1970-01-01 00:00");
        assert_eq!(date(1_709_210_096_000.0), "2024-02-29 12:34");
        assert_eq!(date(1_798_761_540_000.0), "2026-12-31 23:59");
    }

    #[test]
    fn lists_the_notes_that_have_all_the_words() {
        let note = |id: &str, created, title: &str, body: &str| Note {
            id: id.into(),
            title: title.into(),
            created,
            body: body.into(),
            ..Default::default()
        };
        let notes = vec![
            note("a", 0.0, "Launch plan", "Ask Sam."),
            note("b", 6e4, "", "\nSam ships it."),
        ];
        assert_eq!(
            list(notes.clone(), &[]),
            "b  1970-01-01 00:01 UTC  Sam ships it.\na  1970-01-01 00:00 UTC  Launch plan\n"
        );
        let words = ["sam".into(), "launch".into()];
        assert!(list(notes, &words).starts_with("a  "));
    }

    #[test]
    fn takes_the_languages_and_terms_of_the_app() {
        let dir = std::env::temp_dir().join(format!("tinyscribe-cli-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let settings =
            r#"{"languages":["vi"],"vocabulary":"Kubernetes\n\nmy email = a@b.c","vim":true}"#;
        let storage = serde_json::json!({ "settings": settings }).to_string();
        std::fs::write(dir.join("storage.json"), storage).unwrap();
        let read = Settings::read(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(read.languages, ["vi"]);
        assert_eq!(read.terms(), ["Kubernetes"]);
        assert!(Settings::read(&dir).languages.is_empty());
    }
}
