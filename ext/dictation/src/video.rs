//! The sound of videos on the web, fetched with the user's own yt-dlp.

use std::{
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use crate::agents::{RUNS, alone, cancel as end, find, search_path};

const PROGRAM: &str = "yt-dlp";
const RUN: &str = "video";

/// What was fetched.
#[derive(Debug, PartialEq)]
pub struct Fetched {
    pub path: PathBuf,
    pub title: String,
}

pub fn available() -> bool {
    find(PROGRAM).is_some()
}

/// Fetches the sound of the video at `url` into `dir`, which it empties
/// first, telling how much is done, from 0 to 1. `None` when cancelled.
pub fn fetch(
    url: &str,
    dir: &Path,
    on_progress: impl FnMut(f64),
) -> Result<Option<Fetched>, String> {
    let program = find(PROGRAM).ok_or("yt-dlp is not installed on this computer.")?;
    fetch_with(&program, url, dir, on_progress)
}

fn fetch_with(
    program: &Path,
    url: &str,
    dir: &Path,
    mut on_progress: impl FnMut(f64),
) -> Result<Option<Fetched>, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("This is not a link to a video.".into());
    }
    clear(dir);
    std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    let path = std::env::join_paths(search_path()).map_err(|e| e.to_string())?;
    let mut child = alone(&mut Command::new(program))
        // The user's settings may convert, rename or split what is fetched.
        .args([
            "--ignore-config",
            // Windows has another by default.
            "--encoding",
            "utf-8",
            "--no-playlist",
            "--match-filters",
            "!is_live",
        ])
        // One stream as it comes: joining or converting would need ffmpeg.
        // Opus first, as some of YouTube's AAC is a kind TinyScribe cannot read.
        .args(["-f", "ba[acodec=opus]/ba[ext=m4a]/ba/b", "--fixup", "never"])
        .args(["--no-part", "-o", "sound.%(ext)s"])
        .args(["--no-simulate", "--print", "before_dl:T%(title)s"])
        .args(["--progress", "--newline"])
        .args(["--progress-template", "download:P%(progress._percent_str)s"])
        // Nothing after this is an option.
        .args(["--", url])
        .current_dir(dir)
        .env("PATH", path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("yt-dlp could not be started: {e}"))?;
    RUNS.lock().unwrap().insert(RUN.to_owned(), child.id());

    let mut stderr = child.stderr.take().expect("piped");
    let errors = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = stderr.read_to_end(&mut text);
        String::from_utf8_lossy(&text).into_owned()
    });
    let mut title = String::new();
    let mut lines = BufReader::new(child.stdout.take().expect("piped"));
    let mut line = Vec::new();
    while lines.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
        let text = String::from_utf8_lossy(&line);
        if let Some(t) = text.strip_prefix('T') {
            title = t.trim().to_owned();
        } else if let Some(percent) = text
            .strip_prefix('P')
            .and_then(|p| p.trim().strip_suffix('%')?.trim().parse::<f64>().ok())
        {
            on_progress((percent / 100.0).clamp(0.0, 1.0));
        }
        line.clear();
    }
    let status = child.wait();
    let cancelled = RUNS.lock().unwrap().remove(RUN).is_none();
    let errors = errors.join().unwrap_or_default();
    if cancelled {
        clear(dir);
        return Ok(None);
    }
    if !status.map_err(|e| e.to_string())?.success() {
        clear(dir);
        return Err(reason(&errors));
    }
    let file = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .find(|p| p.file_stem().is_some_and(|s| s == "sound"));
    match file {
        Some(path) => Ok(Some(Fetched { path, title })),
        // The filter left it out.
        None => Err("This video is still live. Try again once it has ended.".into()),
    }
}

/// Why yt-dlp failed, in its own words, without its names for things.
fn reason(errors: &str) -> String {
    let said = errors
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix("ERROR: "))
        .map(
            |l| match l.strip_prefix('[').and_then(|l| l.split_once("] ")) {
                Some((_, rest)) => rest,
                None => l,
            },
        )
        .unwrap_or("it did not say why");
    format!("yt-dlp could not get this video: {said} If it worked before, update yt-dlp.")
}

pub fn cancel() {
    end(RUN);
}

/// Deletes what was fetched.
pub fn clear(dir: &Path) {
    if let Err(e) = std::fs::remove_dir_all(dir)
        && e.kind() != std::io::ErrorKind::NotFound
    {
        log::warn!("{} is left behind: {e}", dir.display());
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// Runs `script` in place of yt-dlp.
    fn with(name: &str, script: &str, url: &str) -> (Result<Option<Fetched>, String>, Vec<f64>) {
        let root =
            std::env::temp_dir().join(format!("tinyscribe-video-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let program = root.join("yt-dlp");
        std::fs::write(&program, format!("#!/bin/sh\n{script}")).unwrap();
        std::fs::set_permissions(&program, PermissionsExt::from_mode(0o755)).unwrap();
        let mut seen = Vec::new();
        let result = fetch_with(&program, url, &root.join("out"), |p| seen.push(p));
        std::fs::remove_dir_all(&root).unwrap();
        (result, seen)
    }

    // One test, as only one video is fetched at a time.
    #[test]
    fn reads_what_yt_dlp_says() {
        let url = "https://youtu.be/x";
        let (result, seen) = with(
            "ok",
            "echo 'TA talk'; echo 'P  50.0%'; echo 'P100.0%'; touch sound.webm",
            url,
        );
        let fetched = result.unwrap().unwrap();
        assert_eq!(fetched.title, "A talk");
        assert!(fetched.path.ends_with("out/sound.webm"));
        assert_eq!(seen, [0.5, 1.0]);

        let (result, _) = with(
            "bad",
            "echo 'ERROR: [youtube] x: Video unavailable.' >&2; exit 1",
            url,
        );
        assert!(result.unwrap_err().contains("video: x: Video unavailable."));

        let (result, _) = with("live", "exit 0", url);
        assert!(result.unwrap_err().contains("still live"));

        // An option in place of a link never reaches the program.
        let (result, _) = with("option", "touch sound.webm", "--exec=touch /tmp/x");
        assert!(result.unwrap_err().contains("not a link"));
    }
}
