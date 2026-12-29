//! Recognition: tinyasr sessions on a thread of their own, fed by the
//! microphone and, in a call, by what the computer plays.

use std::{
    panic::{AssertUnwindSafe, catch_unwind},
    path::{Path, PathBuf},
    sync::{
        Arc, LazyLock,
        atomic::{AtomicU8, Ordering},
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    time::{Duration, Instant},
};

use tinyasr::{DEFAULT_BEAM, Event, Models, SAMPLE_RATE, Session, Transcription, Word, lid};

use crate::{
    media::Media,
    mic::{Capture, Input, Mic, NO_MICROPHONE},
    models::{CATALOG, LANGUAGE_ID, PARAGRAPHS, Store, VAD},
    resample::Resampler,
    wave::Wave,
};

/// Loaded models are dropped after this long without a dictation.
const KEEP_LOADED: Duration = Duration::from_secs(5 * 60);
/// Recorded past the stop, so the last word is whole.
const TAIL: Duration = Duration::from_millis(200);
/// Speech to hear before deciding which language it is.
const DETECT_SPEECH: usize = 5 * SAMPLE_RATE as usize / 2;
/// The longest to wait for it.
const DETECT_AT_MOST: usize = 60 * SAMPLE_RATE as usize;
/// An input that sent nothing for this long has nothing to send.
const QUIET: Duration = Duration::from_millis(700);
/// How often a file's transcription reports what it has.
const REPORT: Duration = Duration::from_millis(500);

/// Silence of this long starts a new segment.
const PAUSE: f32 = 1.6;
/// A segment ends at the first sentence end past this many bytes.
const LONG: usize = 280;

/// Who is heard through an input.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Speaker {
    Me,
    Others,
}

/// Where the sound comes from.
#[derive(Clone)]
pub enum Source {
    /// Heard now, until the user stops.
    Inputs(Vec<(Speaker, Input)>),
    /// An audio or video file, and how many seconds it may last.
    File(PathBuf, Option<f64>),
}

/// What to recognize, and how.
#[derive(Clone)]
pub struct Request {
    pub store: Store,
    pub source: Source,
    /// The languages it may be: one, or several to detect among.
    pub languages: Vec<String>,
    /// Words to listen for.
    pub vocabulary: Vec<String>,
    /// Where to keep the sound, and how many seconds in to go on.
    pub keep: Option<(PathBuf, f64)>,
}

/// Something one speaker said, uninterrupted.
#[derive(Clone, Debug, PartialEq)]
pub struct Segment {
    pub speaker: Speaker,
    pub start: f32,
    pub end: f32,
    pub text: String,
}

/// What a running recording reports.
pub enum Update {
    /// The inputs are open.
    Recording,
    Language(String),
    /// How loud the last moment was, 0 to 1.
    Level(f32),
    /// What is settled so far.
    Settled(Vec<Segment>),
    /// The newest words, which may still change.
    Open(Vec<Segment>),
    /// How much of a file is done, 0 to 1, where it says how long it is.
    Progress(Option<f32>),
    /// The inputs are closed and the text is being settled.
    Finishing,
    Done(Result<Option<Transcript>, String>),
}

pub struct Transcript {
    pub segments: Vec<Segment>,
    /// Everything as one text, in paragraphs.
    pub text: String,
    pub language: String,
    pub seconds: f64,
    /// An input went away before the user stopped.
    pub interrupted: bool,
}

const RUN: u8 = 0;
const STOP: u8 = 1;
const CANCEL: u8 = 2;

/// Ends a dictation from outside.
#[derive(Clone, Default)]
pub struct Control(Arc<AtomicU8>);

impl Control {
    pub fn stop(&self) {
        // Not over a cancel.
        let _ = self
            .0
            .compare_exchange(RUN, STOP, Ordering::Relaxed, Ordering::Relaxed);
    }

    pub fn cancel(&self) {
        self.0.store(CANCEL, Ordering::Relaxed);
    }

    fn get(&self) -> u8 {
        self.0.load(Ordering::Relaxed)
    }
}

type Report = Box<dyn FnMut(Update) + Send>;
type Job = (Request, Control, Report);

static WORKER: LazyLock<Sender<Job>> = LazyLock::new(|| {
    let (send, jobs) = channel();
    std::thread::Builder::new()
        .name("recognizer".into())
        .spawn(move || work(&jobs))
        .expect("the system starts a thread");
    send
});

/// Records and recognizes until `control` ends it. `report` is called on the
/// recognizer's thread; `Update::Done` is the last call.
pub fn start(request: Request, control: Control, report: impl FnMut(Update) + Send + 'static) {
    let _ = WORKER.send((request, control, Box::new(report)));
}

fn work(jobs: &Receiver<Job>) {
    let mut loaded = Loaded::default();
    loop {
        match jobs.recv_timeout(KEEP_LOADED) {
            Ok((request, control, mut report)) => {
                run(&request, &control, &mut loaded, &mut report);
            }
            Err(RecvTimeoutError::Timeout) => {
                loaded = Loaded::default();
                // Nothing to drop until the next dictation: wait without waking.
                let Ok((request, control, mut report)) = jobs.recv() else {
                    return;
                };
                run(&request, &control, &mut loaded, &mut report);
            }
            Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}

fn run(request: &Request, control: &Control, loaded: &mut Loaded, report: &mut Report) {
    let result = match &request.source {
        Source::Inputs(inputs) => dictate(request, inputs, control, loaded, report),
        // A damaged file may break its decoder, which must not end this thread.
        Source::File(path, at_most) => catch_unwind(AssertUnwindSafe(|| {
            transcribe(request, path, *at_most, control, loaded, report)
        }))
        .unwrap_or_else(|_| Err("The file is damaged.".into())),
    };
    report(Update::Done(result));
}

/// The models of the last dictation, ready for the next.
#[derive(Default)]
struct Loaded {
    asr: Option<(PathBuf, Models)>,
    detector: Option<lid::Model>,
}

fn threads() -> usize {
    // Half the machine: the app being dictated into needs the rest.
    std::thread::available_parallelism().map_or(1, |n| (n.get() / 2).clamp(1, 4))
}

impl Loaded {
    fn asr(&mut self, store: &Store, language: &str) -> Result<&Models, String> {
        let entry = CATALOG
            .for_language(language)
            .ok_or_else(|| format!("Hark does not know the language {language:?}."))?;
        let path = store.model(&entry.id);
        if self.asr.as_ref().is_none_or(|(p, _)| *p != path) {
            self.asr = None;
            let mut models = Models::load_file(&path, store.path(VAD)).map_err(|e| {
                format!("The language could not be loaded ({e}). Remove it and download it again.")
            })?;
            models.set_para_file(Some(&store.path(PARAGRAPHS)))?;
            models.set_threads(threads());
            self.asr = Some((path, models));
        }
        Ok(&self.asr.as_ref().expect("loaded above").1)
    }

    fn detector(&mut self, store: &Store) -> Result<&lid::Model, String> {
        if self.detector.is_none() {
            let mut model = lid::Model::from_file(store.path(LANGUAGE_ID))?;
            model.set_vad(&std::fs::read(store.path(VAD)).map_err(|e| e.to_string())?)?;
            model.set_threads(threads());
            self.detector = Some(model);
        }
        Ok(self.detector.as_ref().expect("loaded above"))
    }
}

/// Samples of speech in `audio`.
fn speech(detector: &lid::Model, audio: &[f32]) -> usize {
    detector
        .speech_ranges(audio)
        .unwrap_or_default()
        .iter()
        .map(|(from, to)| to - from)
        .sum()
}

/// Which of `languages` is spoken: the first, the user's own order, when that
/// is unclear.
fn detect(detector: &lid::Model, audio: &[f32], languages: &[String]) -> String {
    let names: Vec<&str> = languages.iter().map(String::as_str).collect();
    detector
        .detect(audio, &names)
        .map_or_else(|| languages[0].clone(), |(code, _)| code)
}

/// Refuses a file of `seconds` that lasts longer than it may without a license.
fn check_length(seconds: f64, at_most: Option<f64>) -> Result<(), String> {
    match at_most {
        // Formats pad the sound a little.
        Some(most) if seconds > most + 1.0 => Err(format!(
            "It is longer than {} minutes, which needs a license. You can buy one in Settings.",
            (most / 60.0).round()
        )),
        _ => Ok(()),
    }
}

/// Recognizes a whole file, as fast as the machine allows. `None` when
/// cancelled.
fn transcribe(
    request: &Request,
    path: &Path,
    at_most: Option<f64>,
    control: &Control,
    loaded: &mut Loaded,
    report: &mut Report,
) -> Result<Option<Transcript>, String> {
    let mut media = Media::open(path)?;
    let total = media.seconds;
    check_length(total.unwrap_or(0.0), at_most)?;
    report(Update::Progress(total.map(|_| 0.0)));
    let mut wave = match &request.keep {
        Some((path, at)) => Some(
            Wave::open(path, *at, 1).map_err(|e| format!("The sound could not be kept: {e}"))?,
        ),
        None => None,
    };

    // The file's start, read to hear which language it is.
    let mut heard = Vec::new();
    let language = match &request.languages[..] {
        [] => return Err("Choose a language first.".into()),
        [one] => one.clone(),
        several => {
            let detector = loaded.detector(&request.store)?;
            while heard.len() < DETECT_AT_MOST && speech(detector, &heard) < DETECT_SPEECH {
                if control.get() == CANCEL {
                    return Ok(None);
                }
                // Every step hears all of it again: larger steps, fewer times.
                let from = heard.len();
                while heard.len() < from + 5 * SAMPLE_RATE as usize {
                    let Some(samples) = media.next()? else { break };
                    heard.extend(samples);
                }
                if heard.len() == from {
                    break;
                }
            }
            detect(detector, &heard, several)
        }
    };
    report(Update::Language(language.clone()));

    let models = loaded.asr(&request.store, &language)?;
    let vocabulary: Vec<&str> = request.vocabulary.iter().map(String::as_str).collect();
    let mut recognition = Transcription::new(models, &language, DEFAULT_BEAM)?;
    recognition.set_context_phrases(&vocabulary, 0.0);

    let (mut words, mut samples) = (Vec::new(), 0);
    let mut reported = Instant::now();
    let mut next = (!heard.is_empty()).then_some(heard);
    loop {
        let step = match next.take() {
            Some(heard) => Some(heard),
            None => media.next()?,
        };
        let last = step.is_none();
        if let Some(step) = step {
            samples += step.len();
            // Not every file says how long it is.
            check_length(samples as f64 / f64::from(SAMPLE_RATE), at_most)?;
            if let Some(open) = &mut wave
                && let Err(e) = open.push(0, &step)
            {
                log::error!("the sound is no longer kept: {e}");
                wave = None;
            }
            recognition.push(&step);
        } else {
            recognition.finish();
        }
        while control.get() != CANCEL
            && let Some(piece) = recognition.next()
        {
            words.extend(piece);
            if reported.elapsed() >= REPORT {
                reported = Instant::now();
                report(Update::Settled(split(Speaker::Me, &words)));
                let done = f64::from(recognition.position());
                report(Update::Progress(total.map(|t| (done / t).min(1.0) as f32)));
            }
        }
        if control.get() == CANCEL {
            return Ok(None);
        }
        if last {
            break;
        }
    }
    if let Some(wave) = wave {
        wave.finish()
            .unwrap_or_else(|e| log::error!("the sound was not kept whole: {e}"));
    }
    Ok(Some(Transcript {
        segments: split(Speaker::Me, &words),
        text: write(&words).trim().to_owned(),
        language,
        seconds: samples as f64 / f64::from(SAMPLE_RATE),
        interrupted: false,
    }))
}

/// `None` when cancelled.
fn dictate(
    request: &Request,
    inputs: &[(Speaker, Input)],
    control: &Control,
    loaded: &mut Loaded,
    report: &mut Report,
) -> Result<Option<Transcript>, String> {
    // The inputs first: what is said while a model loads waits in their
    // channels.
    let mut tracks = Vec::new();
    for (speaker, input) in inputs {
        let mic = match Mic::open(input) {
            // A desktop without one can still write down a call it plays.
            Err(e) if e == NO_MICROPHONE && inputs.len() > 1 => continue,
            mic => mic?,
        };
        tracks.push(Track {
            index: tracks.len(),
            speaker: *speaker,
            audio: Audio::new(mic),
            said: Said::default(),
        });
    }
    report(Update::Recording);
    let mut meter = Meter::default();
    let mut wave = match &request.keep {
        Some((path, at)) => Some(
            Wave::open(path, *at, tracks.len())
                .map_err(|e| format!("The sound could not be kept: {e}"))?,
        ),
        None => None,
    };

    let mut heard: Vec<Vec<f32>> = vec![Vec::new(); tracks.len()];
    let language = match &request.languages[..] {
        [] => return Err("Choose a language first.".into()),
        [one] => one.clone(),
        several => {
            let detector = loaded.detector(&request.store)?;
            let (mut more, mut checked) = (true, 0);
            // The track with the most speech decides.
            let mut most = (0, 0);
            while more && most.0 < DETECT_SPEECH && heard[0].len() < DETECT_AT_MOST {
                more = false;
                for (track, heard) in tracks.iter_mut().zip(&mut heard) {
                    if let Some(samples) = track.next(control, &mut meter, &mut wave)? {
                        heard.extend(samples);
                        more = true;
                    }
                }
                meter.report(report);
                let longest = heard.iter().map(Vec::len).max().unwrap_or(0);
                if !more || longest >= checked + SAMPLE_RATE as usize {
                    checked = longest;
                    let spoken = heard.iter().map(|h| speech(detector, h)).zip(0..);
                    most = spoken.max().unwrap_or_default();
                }
            }
            if control.get() == CANCEL {
                return Ok(None);
            }
            detect(detector, &heard[most.1], several)
        }
    };
    report(Update::Language(language.clone()));

    let started = Instant::now();
    let models = loaded.asr(&request.store, &language)?;
    let words: Vec<&str> = request.vocabulary.iter().map(String::as_str).collect();
    let mut sessions = Vec::new();
    for (track, heard) in tracks.iter_mut().zip(heard) {
        let options = tinyasr::Options {
            clock: Some(Box::new(move || started.elapsed().as_secs_f64())),
            ..Default::default()
        };
        let mut session = Session::new(models, &language, options)?;
        session.set_context_phrases(&words, 0.0);
        track.said.apply(session.push(&heard));
        sessions.push(session);
    }

    let mut more = true;
    while more {
        more = false;
        let (mut settled, mut open) = (false, false);
        for (track, session) in tracks.iter_mut().zip(&mut sessions) {
            if let Some(samples) = track.next(control, &mut meter, &mut wave)? {
                let changed = track.said.apply(session.push(&samples));
                settled |= changed.settled;
                open |= changed.open;
                more = true;
            }
        }
        meter.report(report);
        if settled {
            report(Update::Settled(segments(&tracks, |t| &t.said.words)));
        }
        if settled || open {
            report(Update::Open(segments(&tracks, |t| &t.said.open)));
        }
    }
    if control.get() == CANCEL {
        return Ok(None);
    }
    let seconds = tracks.iter().map(|t| t.audio.seconds()).fold(0.0, f64::max);
    // Closed before the rest of the work, so the microphone's light goes off
    // when the user stops.
    tracks.iter_mut().for_each(|t| t.audio.close());
    if let Some(wave) = wave {
        // The text is worth more than the sound: a full disk loses only that.
        wave.finish()
            .unwrap_or_else(|e| log::error!("the sound was not kept whole: {e}"));
    }
    report(Update::Finishing);
    for (track, session) in tracks.iter_mut().zip(&mut sessions) {
        track.said.apply(session.finish());
    }
    let segments = segments(&tracks, |t| &t.said.words);
    let text = match &tracks[..] {
        // As the recognizer laid it out in paragraphs.
        [one] => write(&one.said.words).trim().to_owned(),
        _ => segments
            .iter()
            .map(|s| s.text.as_str())
            .collect::<Vec<_>>()
            .join("\n\n"),
    };
    Ok(Some(Transcript {
        segments,
        text,
        language,
        seconds,
        interrupted: tracks.iter().any(|t| t.audio.lost),
    }))
}

/// One input and what was recognized in it.
struct Track {
    index: usize,
    speaker: Speaker,
    audio: Audio,
    said: Said,
}

/// What a session recognized: settled words, and the newest, still open.
#[derive(Default)]
struct Said {
    words: Vec<Word>,
    open: Vec<Word>,
}

#[derive(Default)]
struct Changed {
    settled: bool,
    open: bool,
}

impl Track {
    /// The input's next samples, written to `wave` on the way.
    fn next(
        &mut self,
        control: &Control,
        meter: &mut Meter,
        wave: &mut Option<Wave>,
    ) -> Result<Option<Vec<f32>>, String> {
        let samples = self.audio.next(control, meter)?;
        if let (Some(samples), Some(open)) = (&samples, &mut *wave)
            && let Err(e) = open.push(self.index, samples)
        {
            log::error!("the sound is no longer kept: {e}");
            *wave = None;
        }
        Ok(samples)
    }
}

impl Said {
    fn apply(&mut self, events: Vec<Event>) -> Changed {
        let mut changed = Changed::default();
        for event in events {
            match event {
                Event::Commit(words) => {
                    self.words.extend(words);
                    changed.settled = true;
                }
                Event::Replace(words) => {
                    self.words = words;
                    changed.settled = true;
                }
                Event::Partial { open, tail } => {
                    self.open = open;
                    self.open.extend(tail);
                    changed.open = true;
                }
                Event::Eou { .. } => {}
            }
        }
        changed
    }
}

/// What everyone said, in the order it was said.
fn segments(tracks: &[Track], words: impl Fn(&Track) -> &Vec<Word>) -> Vec<Segment> {
    let mut all: Vec<Segment> = tracks
        .iter()
        .flat_map(|t| split(t.speaker, words(t)))
        .collect();
    all.sort_by(|a, b| a.start.total_cmp(&b.start));
    all
}

/// Cuts words into segments: at pauses, at paragraphs, and between sentences
/// once one gets long.
fn split(speaker: Speaker, words: &[Word]) -> Vec<Segment> {
    let mut out: Vec<Segment> = Vec::new();
    let mut fresh = true;
    for word in words {
        if word.text.starts_with('\n') {
            fresh = true;
            continue;
        }
        if let Some(last) = out.last_mut()
            && !fresh
            && word.start - last.end < PAUSE
            && !(last.text.len() > LONG
                && last
                    .text
                    .ends_with(['.', '?', '!', '。', '？', '！', '।', '؟']))
        {
            if !word.join {
                last.text.push(' ');
            }
            last.text.push_str(&word.text);
            last.end = word.end;
        } else {
            out.push(Segment {
                speaker,
                start: word.start,
                end: word.end,
                text: word.text.clone(),
            });
        }
        fresh = false;
    }
    out
}

/// An input's sound at the recognizer's rate, until the user stops.
struct Audio {
    /// `None` once closed.
    mic: Option<Mic>,
    resampler: Resampler,
    opened: Instant,
    received: Instant,
    samples: usize,
    stopping: Option<Instant>,
    /// The device went away.
    lost: bool,
}

impl Audio {
    fn new(mic: Mic) -> Self {
        Self {
            resampler: Resampler::new(mic.rate),
            mic: Some(mic),
            opened: Instant::now(),
            received: Instant::now(),
            samples: 0,
            stopping: None,
            lost: false,
        }
    }

    fn close(&mut self) {
        self.mic = None;
    }

    fn seconds(&self) -> f64 {
        self.samples as f64 / f64::from(SAMPLE_RATE)
    }

    /// The next samples (possibly none yet), or `None` at the end.
    fn next(&mut self, control: &Control, meter: &mut Meter) -> Result<Option<Vec<f32>>, String> {
        let Some(mic) = &self.mic else {
            return Ok(None);
        };
        match control.get() {
            CANCEL => return Ok(None),
            STOP if self.stopping.is_none() => self.stopping = Some(Instant::now()),
            _ => {}
        }
        // What was captured before the stop is still read when recognition is
        // behind; the tail is counted from there.
        let over = self.stopping.is_some_and(|at| at.elapsed() >= TAIL);
        let first = if over {
            mic.samples.try_recv().ok()
        } else {
            mic.samples.recv_timeout(Duration::from_millis(40)).ok()
        };
        let Some(first) = first else {
            if over {
                self.close();
                return Ok(None);
            }
            // Nothing plays on the computer: its input sends nothing at all.
            // Silence in its place keeps the inputs' times together.
            if self.received.elapsed() < QUIET {
                return Ok(Some(Vec::new()));
            }
            let due = (self.opened.elapsed().as_secs_f64() * f64::from(SAMPLE_RATE)) as usize;
            let missing = due.saturating_sub(self.samples);
            let gap = if missing > SAMPLE_RATE as usize / 2 {
                missing
            } else {
                0
            };
            self.samples += gap;
            return Ok(Some(vec![0.0; gap]));
        };
        let mut out = Vec::new();
        let mut lost = None;
        // All there is, up to a second: larger steps catch up faster.
        for capture in std::iter::once(first).chain(mic.samples.try_iter()) {
            match capture {
                Capture::Samples(samples) => {
                    meter.hear(&samples);
                    self.resampler.push(&samples, &mut out);
                }
                Capture::Lost(error) => {
                    lost = Some(error);
                    break;
                }
            }
            if out.len() >= SAMPLE_RATE as usize {
                break;
            }
        }
        self.samples += out.len();
        if let Some(error) = lost {
            log::warn!("input lost: {error}");
            self.close();
            self.lost = true;
            // What was said until now is kept; the other input goes on.
            if self.samples == 0 {
                return Err(format!("The sound could not be recorded: {error}"));
            }
        }
        Ok(Some(out))
    }
}

/// The loudest input, reported about 15 times a second.
#[derive(Default)]
struct Meter {
    peak: f32,
    reported: Option<Instant>,
}

impl Meter {
    fn hear(&mut self, samples: &[f32]) {
        self.peak = self.peak.max(loudness(samples));
    }

    fn report(&mut self, report: &mut Report) {
        if self
            .reported
            .is_none_or(|at| at.elapsed() >= Duration::from_millis(66))
        {
            report(Update::Level(self.peak));
            self.peak = 0.0;
            self.reported = Some(Instant::now());
        }
    }
}

/// 0 for silence to 1 for loud speech, on a scale of decibels.
fn loudness(samples: &[f32]) -> f32 {
    let power = samples.iter().map(|s| s * s).sum::<f32>() / samples.len().max(1) as f32;
    let db = 10.0 * power.max(1e-10).log10();
    ((db + 55.0) / 45.0).clamp(0.0, 1.0)
}

/// The words as written, each with the space before it when it has one.
fn write(words: &[Word]) -> String {
    let mut out = String::new();
    let mut fresh = false;
    for word in words {
        // Line and paragraph breaks are words of their own.
        let line_break = word.text.starts_with('\n');
        if !word.join && !line_break && !fresh {
            out.push(' ');
        }
        out.push_str(&word.text);
        fresh = line_break;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_may_be_too_long() {
        assert!(check_length(9000.0, None).is_ok());
        assert!(check_length(600.5, Some(600.0)).is_ok());
        let error = check_length(700.0, Some(600.0)).unwrap_err();
        assert!(error.contains("10 minutes"), "{error}");
    }

    #[test]
    fn a_long_file_is_refused_before_anything_is_loaded() {
        // No model is there: getting to one would be another error.
        let request = Request {
            store: Store::new(Path::new("/nonexistent")),
            source: Source::File("tests/media/tone.mp3".into(), Some(0.0)),
            languages: vec!["en".into()],
            vocabulary: Vec::new(),
            keep: None,
        };
        let mut report: Report = Box::new(|_| {});
        let Source::File(path, at_most) = &request.source else {
            unreachable!()
        };
        let result = transcribe(
            &request,
            path,
            *at_most,
            &Control::default(),
            &mut Loaded::default(),
            &mut report,
        );
        assert!(result.is_err_and(|e| e.contains("needs a license")));
    }

    fn word(text: &str, join: bool) -> Word {
        Word {
            text: text.into(),
            start: 0.0,
            end: 0.0,
            join,
        }
    }

    #[test]
    fn writes_words_with_their_spaces_and_breaks() {
        let words = [word("Hello,", false), word("wor", false), word("ld.", true)];
        assert_eq!(write(&words), " Hello, world.");
        let words = [
            word("One.", false),
            word("\n\n", false),
            word("Two.", false),
        ];
        assert_eq!(write(&words), " One.\n\nTwo.");
    }

    #[test]
    fn segments_end_at_pauses_and_paragraphs() {
        let at = |text: &str, start: f32| Word {
            text: text.into(),
            start,
            end: start + 0.3,
            join: false,
        };
        let words = [
            at("One", 0.0),
            at("two.", 0.4),
            at("Three.", 5.0),
            at("\n\n", 5.3),
            at("Four.", 5.5),
        ];
        let texts: Vec<_> = split(Speaker::Me, &words)
            .into_iter()
            .map(|s| (s.start, s.text))
            .collect();
        assert_eq!(
            texts,
            [
                (0.0, "One two.".into()),
                (5.0, "Three.".into()),
                (5.5, "Four.".to_owned())
            ]
        );
    }

    #[test]
    fn a_long_segment_ends_with_its_sentence() {
        let words: Vec<Word> = (0..200)
            .map(|i| Word {
                text: if i % 10 == 9 { "end." } else { "word" }.into(),
                start: i as f32 * 0.3,
                end: i as f32 * 0.3 + 0.2,
                join: false,
            })
            .collect();
        let segments = split(Speaker::Me, &words);
        assert!(segments.len() > 2);
        assert!(
            segments
                .iter()
                .all(|s| s.text.ends_with("end.") && s.text.len() < 2 * LONG)
        );
    }

    #[test]
    fn silence_is_zero_and_speech_is_visible() {
        assert_eq!(loudness(&[0.0; 160]), 0.0);
        assert!(loudness(&[0.05; 160]) > 0.4);
        assert_eq!(loudness(&[]), 0.0);
    }

    #[test]
    fn a_stop_does_not_undo_a_cancel() {
        let control = Control::default();
        control.cancel();
        control.stop();
        assert_eq!(control.get(), CANCEL);
    }

    /// Records for real: needs a sound server playing speech into the inputs
    /// and the models in `$HARK_DATA/models`; `$HARK_LANGUAGES` are the
    /// candidates and `$HARK_SECONDS` how long to listen.
    #[test]
    #[ignore = "needs sound and models"]
    fn records_a_call() {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
        let request = Request {
            store: Store::new(var("HARK_DATA").as_ref()),
            source: Source::Inputs(vec![
                (Speaker::Me, Input::Microphone(None)),
                (Speaker::Others, Input::Computer),
            ]),
            languages: var("HARK_LANGUAGES")
                .split(',')
                .map(str::to_owned)
                .collect(),
            vocabulary: Vec::new(),
            keep: Some((
                std::path::Path::new(&var("HARK_DATA")).join("test.wav"),
                0.0,
            )),
        };
        let (control, (send, updates)) = (Control::default(), channel());
        start(request, control.clone(), move |u| drop(send.send(u)));
        let (from, seconds) = (Instant::now(), var("HARK_SECONDS").parse().unwrap());
        let mut loudest = 0.0f32;
        for update in updates {
            if from.elapsed() > Duration::from_secs(seconds) {
                control.stop();
            }
            match update {
                Update::Level(level) => loudest = loudest.max(level),
                Update::Language(code) => println!("{:.1?} language {code}", from.elapsed()),
                Update::Recording => println!("{:.1?} recording", from.elapsed()),
                Update::Finishing => println!("{:.1?} finishing", from.elapsed()),
                Update::Done(result) => {
                    println!("{:.1?} done", from.elapsed());
                    let transcript = result.unwrap().unwrap();
                    transcript.segments.iter().for_each(|s| println!("{s:?}"));
                    assert!(transcript.segments.iter().any(|s| s.speaker == Speaker::Me));
                    assert!(
                        transcript
                            .segments
                            .iter()
                            .any(|s| s.speaker == Speaker::Others)
                    );
                }
                Update::Settled(_) | Update::Open(_) | Update::Progress(_) => {}
            }
        }
        assert!(loudest > 0.3, "{loudest}");
    }

    /// Needs the models in `$HARK_DATA/models` and speech in `$HARK_FILE`;
    /// `$HARK_LANGUAGES` are the candidates.
    #[test]
    #[ignore = "needs models and a file"]
    fn transcribes_a_file() {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
        let request = Request {
            store: Store::new(var("HARK_DATA").as_ref()),
            source: Source::File(
                var("HARK_FILE").into(),
                std::env::var("HARK_AT_MOST")
                    .ok()
                    .map(|s| s.parse().unwrap()),
            ),
            languages: var("HARK_LANGUAGES")
                .split(',')
                .map(str::to_owned)
                .collect(),
            vocabulary: Vec::new(),
            keep: Some((Path::new(&var("HARK_DATA")).join("test.wav"), 0.0)),
        };
        let (send, updates) = channel();
        let from = Instant::now();
        start(request, Control::default(), move |u| drop(send.send(u)));
        let mut progress = 0.0;
        for update in updates {
            match update {
                Update::Progress(Some(now)) => {
                    assert!(now >= progress, "{now} after {progress}");
                    progress = now;
                }
                Update::Language(code) => println!("language {code}"),
                Update::Done(result) => {
                    let t = result.unwrap().unwrap();
                    println!(
                        "{:.1} s of sound in {:.1?}, {progress}",
                        t.seconds,
                        from.elapsed()
                    );
                    t.segments.iter().for_each(|s| println!("{s:?}"));
                    assert!(!t.segments.is_empty());
                }
                _ => {}
            }
        }
    }
}
