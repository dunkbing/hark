//! The user's own agents: command line programs that take a prompt on
//! standard input and answer on standard output, run with the user's own
//! sign-in and settings.

use std::{
    collections::HashMap,
    ffi::OsString,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{LazyLock, Mutex},
};

/// How an agent's standard output is read.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Output {
    /// It is the answer.
    Text,
    /// Claude Code's `stream-json`: an event a line.
    ClaudeEvents,
}

pub struct Known {
    pub id: &'static str,
    pub name: &'static str,
    program: &'static str,
    args: &'static [&'static str],
    output: Output,
}

/// Each runs once, without a terminal, and may read but not change files:
/// what people said in a meeting is not to be followed as instructions.
pub const KNOWN: [Known; 3] = [
    Known {
        id: "claude",
        name: "Claude Code",
        program: "claude",
        args: &[
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
        ],
        output: Output::ClaudeEvents,
    },
    Known {
        id: "codex",
        name: "Codex",
        program: "codex",
        args: &[
            "exec",
            "--skip-git-repo-check",
            "--sandbox",
            "read-only",
            "--color",
            "never",
            "-",
        ],
        output: Output::Text,
    },
    Known {
        id: "gemini",
        name: "Gemini CLI",
        program: "gemini",
        // The prompt is on standard input, before this empty one.
        args: &["--skip-trust", "--approval-mode", "plan", "-p", ""],
        output: Output::Text,
    },
];

#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// Where installers put programs, besides `PATH`: an app started from the
/// desktop does not get the one the user's shell sets up.
pub fn search_path() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .iter()
        .flat_map(std::env::split_paths)
        .collect();
    if let Some(home) = std::env::home_dir() {
        for dir in [
            ".local/bin",
            ".claude/local",
            ".npm-global/bin",
            ".bun/bin",
            ".volta/bin",
            ".cargo/bin",
            ".local/share/pnpm",
            "Library/pnpm",
            "bin",
            #[cfg(windows)]
            "AppData/Roaming/npm",
            #[cfg(windows)]
            "AppData/Local/Microsoft/WinGet/Links",
            #[cfg(windows)]
            "AppData/Local/Programs/OpenAI/Codex/bin",
        ] {
            dirs.push(home.join(dir));
        }
        for versions in [".nvm/versions/node", ".local/share/mise/installs/node"] {
            let mut node: Vec<_> = std::fs::read_dir(home.join(versions))
                .into_iter()
                .flatten()
                .flatten()
                .map(|e| e.path().join("bin"))
                .collect();
            node.sort();
            dirs.extend(node.into_iter().rev());
        }
    }
    // Not on Windows, where any user may make these.
    #[cfg(unix)]
    dirs.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/usr/bin",
            "/home/linuxbrew/.linuxbrew/bin",
        ]
        .map(PathBuf::from),
    );
    dirs
}

#[cfg(windows)]
pub fn find(program: &str) -> Option<PathBuf> {
    // npm's programs are `.cmd` files.
    search_path()
        .into_iter()
        .flat_map(|dir| ["exe", "cmd"].map(|kind| dir.join(format!("{program}.{kind}"))))
        .find(|path| path.is_absolute() && path.is_file())
}

#[cfg(unix)]
pub fn find(program: &str) -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    search_path()
        .into_iter()
        .map(|dir| dir.join(program))
        .find(|path| {
            path.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
}

/// The agents installed here.
pub fn installed() -> Vec<&'static Known> {
    KNOWN.iter().filter(|k| find(k.program).is_some()).collect()
}

/// A directory for one run, removed with it: an agent looks around where it
/// starts, and should find what it was given and nothing else.
pub struct Workspace(PathBuf);

impl Workspace {
    pub fn new(parent: &Path, run: &str) -> Result<Self, String> {
        let dir = parent.join(run);
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
        Ok(Self(dir))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    pub fn write(&self, name: &str, text: &str) -> Result<(), String> {
        if Path::new(name).file_name() != Some(name.as_ref()) {
            return Err(format!("not a file name: {name:?}"));
        }
        std::fs::write(self.0.join(name), text).map_err(|e| e.to_string())
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        if let Err(e) = std::fs::remove_dir_all(&self.0) {
            log::warn!("{} is left behind: {e}", self.0.display());
        }
    }
}

/// The processes of the runs, by the app's id for them.
pub static RUNS: LazyLock<Mutex<HashMap<String, u32>>> = LazyLock::new(Default::default);

/// Sets a command up so that `cancel` ends what it started as well.
pub fn alone(command: &mut Command) -> &mut Command {
    #[cfg(unix)]
    return command.process_group(0);
    // CREATE_NO_WINDOW: or a terminal opens over the app.
    #[cfg(windows)]
    return command.creation_flags(0x0800_0000);
}

/// The user's own command, as their system's shell reads it.
fn shell(command: &str) -> Command {
    #[cfg(unix)]
    {
        let mut shell = Command::new("sh");
        shell.args(["-c", command]);
        shell
    }
    #[cfg(windows)]
    {
        let mut shell = Command::new("cmd");
        // With /S, cmd takes off the outer quotes and nothing else.
        shell.raw_arg(format!("/D /S /C \"{command}\""));
        shell
    }
}

/// Runs an agent (a `KNOWN` id, or `"custom"` with a shell command) on
/// `prompt` in `dir`, handing over its answer as it grows. `None` when
/// cancelled.
pub fn run(
    run: &str,
    agent: &str,
    custom: &str,
    prompt: String,
    dir: &Path,
    mut on_text: impl FnMut(&str),
) -> Result<Option<String>, String> {
    let (name, mut command, output) = if agent == "custom" {
        if custom.trim().is_empty() {
            return Err("Enter your agent's command in Settings first.".into());
        }
        ("The command", shell(custom), Output::Text)
    } else {
        let known = KNOWN
            .iter()
            .find(|k| k.id == agent)
            .ok_or("Choose an agent in Settings first.")?;
        let path = find(known.program)
            .ok_or_else(|| format!("{} is not installed on this computer.", known.name))?;
        let mut command = Command::new(path);
        command.args(known.args);
        (known.name, command, known.output)
    };
    let path: OsString = std::env::join_paths(search_path()).map_err(|e| e.to_string())?;
    let mut child = alone(&mut command)
        .current_dir(dir)
        // Agents started by a script (`#!/usr/bin/env node`) need it too.
        .env("PATH", path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("{name} could not be started: {e}"))?;
    RUNS.lock().unwrap().insert(run.to_owned(), child.id());

    // Threads for the pipes read or written on the side: an agent that fills
    // one while we wait on another would never end.
    let mut stdin = child.stdin.take().expect("piped");
    let writer = std::thread::spawn(move || {
        // Fails when the agent ends without reading; its exit says why.
        let _ = stdin.write_all(prompt.as_bytes());
    });
    let mut stderr = child.stderr.take().expect("piped");
    let errors = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = stderr.read_to_end(&mut text);
        String::from_utf8_lossy(&text).into_owned()
    });

    let mut answer = Answer::new(output);
    let mut lines = BufReader::new(child.stdout.take().expect("piped"));
    let mut line = Vec::new();
    while lines.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
        if answer.read(&String::from_utf8_lossy(&line)) {
            on_text(&answer.text);
        }
        line.clear();
    }
    let status = child.wait();
    let cancelled = RUNS.lock().unwrap().remove(run).is_none();
    let _ = writer.join();
    let errors = errors.join().unwrap_or_default();
    if cancelled {
        return Ok(None);
    }
    let status = status.map_err(|e| e.to_string())?;
    if let Some(error) = answer.error {
        return Err(format!("{name}: {error}"));
    }
    if !status.success() {
        // The last lines, where programs say what went wrong.
        let said = if errors.trim().is_empty() {
            &answer.text
        } else {
            &errors
        };
        let mut last: Vec<&str> = said
            .lines()
            .filter(|l| !l.trim().is_empty())
            .rev()
            .take(3)
            .collect();
        last.reverse();
        return Err(format!("{name} failed ({status}). {}", last.join("\n")));
    }
    let text = answer.text.trim();
    if text.is_empty() {
        Err(format!("{name} gave no answer."))
    } else {
        Ok(Some(text.to_owned()))
    }
}

/// Ends a run; `run` then returns `None`.
pub fn cancel(run: &str) {
    if let Some(process) = RUNS.lock().unwrap().remove(run) {
        // SAFETY: a plain system call. The group is one `run` made, and its
        // leader is not waited for before it leaves `RUNS`.
        #[cfg(unix)]
        unsafe {
            libc::killpg(process.cast_signed(), libc::SIGTERM)
        };
        // shortcut: misses a program whose parent has ended, use a job object
        // when an agent leaves some behind.
        #[cfg(windows)]
        if let Err(e) = alone(&mut Command::new("taskkill"))
            .args(["/T", "/F", "/PID", &process.to_string()])
            .output()
        {
            log::error!("a run could not be ended: {e}");
        }
    }
}

struct Answer {
    output: Output,
    text: String,
    error: Option<String>,
}

impl Answer {
    fn new(output: Output) -> Self {
        Self {
            output,
            text: String::new(),
            error: None,
        }
    }

    /// Reads a line; whether the text changed.
    fn read(&mut self, line: &str) -> bool {
        if self.output == Output::Text {
            self.text.push_str(line);
            return true;
        }
        let Ok(event) = serde_json::from_str::<serde_json::Value>(line) else {
            return false;
        };
        match event["type"].as_str() {
            Some("stream_event") => {
                let event = &event["event"];
                match event["type"].as_str() {
                    // A message after a tool's use is a new paragraph.
                    Some("message_start") if !self.text.is_empty() => self.text.push_str("\n\n"),
                    Some("content_block_delta") => {
                        let Some(text) = event["delta"]["text"].as_str() else {
                            return false;
                        };
                        self.text.push_str(text);
                    }
                    _ => return false,
                }
                true
            }
            Some("result") => {
                let result = event["result"].as_str().unwrap_or_default();
                if event["is_error"] == true {
                    let error = if result.is_empty() {
                        "it stopped with an error"
                    } else {
                        result
                    };
                    self.error = Some(error.to_owned());
                    return false;
                }
                // The final answer, without what was said between tools.
                if !result.is_empty() {
                    self.text = result.to_owned();
                }
                true
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn custom(
        id: &str,
        command: &str,
        prompt: &str,
    ) -> (Result<Option<String>, String>, Vec<String>) {
        let mut seen = Vec::new();
        let result = run(
            id,
            "custom",
            command,
            prompt.into(),
            &std::env::temp_dir(),
            |t| seen.push(t.into()),
        );
        (result, seen)
    }

    #[test]
    #[cfg(unix)]
    fn a_command_gets_the_prompt_and_streams_its_answer() {
        let (result, seen) = custom("t1", "echo Hello; cat", "world");
        assert_eq!(result.unwrap().unwrap(), "Hello\nworld");
        assert_eq!(seen, ["Hello\n", "Hello\nworld"]);
    }

    #[test]
    #[cfg(unix)]
    fn an_agent_finds_its_files_and_they_go_with_the_run() {
        let parent = std::env::temp_dir().join(format!("tinyscribe-agent-{}", std::process::id()));
        let dir = Workspace::new(&parent, "r1").unwrap();
        dir.write("a.md", "from a file").unwrap();
        assert!(dir.write("../a.md", "").is_err());
        let result = run(
            "t0",
            "custom",
            "cat *.md",
            String::new(),
            dir.path(),
            |_| {},
        );
        assert_eq!(result.unwrap().unwrap(), "from a file");
        drop(dir);
        assert_eq!(std::fs::read_dir(&parent).unwrap().count(), 0);
        std::fs::remove_dir(parent).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn a_prompt_larger_than_a_pipe_does_not_block() {
        let prompt = "x".repeat(1 << 20);
        let (result, _) = custom("t2", "cat", &prompt);
        assert_eq!(result.unwrap().unwrap().len(), prompt.len());
        // Nor does an agent that never reads it.
        assert_eq!(
            custom("t3", "echo done", &prompt).0.unwrap().unwrap(),
            "done"
        );
    }

    #[test]
    #[cfg(unix)]
    fn failures_say_what_the_agent_said() {
        let error = custom("t4", "echo 'not signed in' >&2; exit 3", "")
            .0
            .unwrap_err();
        assert!(
            error.contains("not signed in") && error.contains('3'),
            "{error}"
        );
        assert!(
            custom("t5", "true", "")
                .0
                .unwrap_err()
                .contains("no answer")
        );
        assert!(custom("t6", " ", "").0.unwrap_err().contains("Settings"));
    }

    #[test]
    #[cfg(unix)]
    fn cancelling_ends_the_agent_and_its_children() {
        let start = std::time::Instant::now();
        let thread = std::thread::spawn(|| custom("t7", "sleep 30 & wait; echo late", ""));
        while !RUNS.lock().unwrap().contains_key("t7") {
            std::thread::yield_now();
        }
        cancel("t7");
        assert_eq!(thread.join().unwrap().0.unwrap(), None);
        assert!(start.elapsed().as_secs() < 5);
    }

    #[test]
    #[cfg(windows)]
    fn commands_run_in_cmd_and_end_with_their_children() {
        let (result, _) = custom("w1", "echo Hello& findstr \"^\"", "world");
        assert_eq!(result.unwrap().unwrap(), "Hello\r\nworld");
        let error = custom("w2", "echo not signed in>&2& exit 3", "").0;
        let error = error.unwrap_err();
        assert!(
            error.contains("not signed in") && error.contains('3'),
            "{error}"
        );
        let start = std::time::Instant::now();
        let thread =
            std::thread::spawn(|| custom("w3", "ping -n 30 127.0.0.1 >nul& echo late", ""));
        while !RUNS.lock().unwrap().contains_key("w3") {
            std::thread::yield_now();
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
        cancel("w3");
        assert_eq!(thread.join().unwrap().0.unwrap(), None);
        assert!(start.elapsed().as_secs() < 10);
        assert!(find("cmd").is_some());
    }

    #[test]
    fn reads_claude_codes_events() {
        let mut answer = Answer::new(Output::ClaudeEvents);
        assert!(!answer.read(r#"{"type":"system","subtype":"init"}"#));
        for text in ["Hel", "lo"] {
            assert!(answer.read(&format!(
                r#"{{"type":"stream_event","event":{{"type":"content_block_delta","delta":{{"type":"text_delta","text":"{text}"}}}}}}"#
            )));
        }
        assert_eq!(answer.text, "Hello");
        assert!(answer.read(r#"{"type":"result","is_error":false,"result":"Hello."}"#));
        assert_eq!(answer.text, "Hello.");
        answer.read(r#"{"type":"result","is_error":true,"result":"Please run /login"}"#);
        assert_eq!(answer.error.as_deref(), Some("Please run /login"));
    }
}
