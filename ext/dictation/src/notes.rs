//! The notes on disk: one JSON file each, so a damaged one costs only itself.

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

use serde::{Serialize, de::DeserializeOwned};

pub struct Notes(PathBuf);

impl Notes {
    pub fn new(data_dir: &Path) -> Self {
        Self(data_dir.join("notes"))
    }

    fn path(&self, id: &str) -> Result<PathBuf, String> {
        // Ids are the app's own; one that is a path is not.
        let plain = !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
        if plain {
            Ok(self.0.join(format!("{id}.json")))
        } else {
            Err(format!("not a note's id: {id:?}"))
        }
    }

    pub fn all<T: DeserializeOwned>(&self) -> Result<Vec<T>, String> {
        let entries = match fs::read_dir(&self.0) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            entries => entries.map_err(|e| format!("The notes could not be read: {e}"))?,
        };
        let mut notes = Vec::new();
        for path in entries.flatten().map(|e| e.path()) {
            if path.extension().is_none_or(|e| e != "json") {
                continue;
            }
            let note = fs::read(&path)
                .map_err(|e| e.to_string())
                .and_then(|bytes| serde_json::from_slice(&bytes).map_err(|e| e.to_string()));
            match note {
                Ok(note) => notes.push(note),
                Err(e) => log::error!("{} is left out: {e}", path.display()),
            }
        }
        Ok(notes)
    }

    pub fn save(&self, id: &str, note: &impl Serialize) -> Result<(), String> {
        let path = self.path(id)?;
        let part = path.with_extension("part");
        let write = || -> std::io::Result<()> {
            fs::create_dir_all(&self.0)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&self.0, fs::Permissions::from_mode(0o700))?;
            }
            let mut file = fs::File::create(&part)?;
            file.write_all(&serde_json::to_vec(note)?)?;
            file.sync_all()?;
            fs::rename(&part, &path)
        };
        write().map_err(|e| format!("The note could not be saved: {e}"))
    }

    /// Where a note's sound is.
    pub fn sound(&self, id: &str) -> Result<PathBuf, String> {
        Ok(self.path(id)?.with_extension("wav"))
    }

    pub fn remove_sound(&self, id: &str) -> Result<(), String> {
        match fs::remove_file(self.sound(id)?) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                Err(format!("The sound could not be deleted: {e}"))
            }
            _ => Ok(()),
        }
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        self.remove_sound(id)?;
        fs::remove_file(self.path(id)?).map_err(|e| format!("The note could not be deleted: {e}"))
    }
}

/// Moves the notes, languages and settings in `old` to `new`, except those
/// `new` has. What a failure leaves behind moves the next time.
pub fn carry_over(old: &Path, new: &Path) -> std::io::Result<()> {
    for name in ["notes", "models"] {
        let (from, to) = (old.join(name), new.join(name));
        if !from.is_dir() {
            continue;
        }
        fs::create_dir_all(&to)?;
        for entry in fs::read_dir(&from)? {
            let entry = entry?;
            let to = to.join(entry.file_name());
            if !to.exists() {
                fs::rename(entry.path(), to)?;
            }
        }
    }
    // The settings and their latest changes, which belong together.
    let settings = ["storage.log", "storage.json"];
    if !settings.iter().any(|name| new.join(name).exists()) {
        for name in settings.iter().filter(|name| old.join(name).exists()) {
            fs::create_dir_all(new)?;
            fs::rename(old.join(name), new.join(name))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_notes_apart_and_skips_damaged_ones() {
        let dir = std::env::temp_dir().join(format!("tinyscribe-notes-{}", std::process::id()));
        let notes = Notes::new(&dir);
        assert_eq!(notes.all::<String>().unwrap(), Vec::<String>::new());
        notes.save("a-1", &"first").unwrap();
        notes.save("a-1", &"changed").unwrap();
        notes.save("b", &"second").unwrap();
        fs::write(dir.join("notes/c.json"), "{").unwrap();
        let mut all = notes.all::<String>().unwrap();
        all.sort();
        assert_eq!(all, ["changed", "second"]);
        notes.remove("b").unwrap();
        assert_eq!(notes.all::<String>().unwrap(), ["changed"]);
        assert!(notes.save("../x", &"").is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn carries_over_what_is_not_there_yet() {
        let dir = std::env::temp_dir().join(format!("tinyscribe-carry-{}", std::process::id()));
        let (old, new) = (dir.join("old"), dir.join("new"));
        carry_over(&old, &new).unwrap();
        assert!(!new.exists());
        for (path, text) in [
            ("old/notes/a.json", "a"),
            ("old/notes/a.wav", "sound"),
            ("old/notes/b.json", "old"),
            ("new/notes/b.json", "new"),
            ("old/models/en", "model"),
            ("old/storage.json", "settings"),
            ("old/storage.log", "changes"),
        ] {
            let path = dir.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        carry_over(&old, &new).unwrap();
        // Settings changed since stay.
        fs::write(old.join("storage.json"), "older").unwrap();
        carry_over(&old, &new).unwrap();
        for (path, text) in [
            ("notes/a.json", "a"),
            ("notes/a.wav", "sound"),
            ("notes/b.json", "new"),
            ("models/en", "model"),
            ("storage.json", "settings"),
            ("storage.log", "changes"),
        ] {
            assert_eq!(fs::read_to_string(new.join(path)).unwrap(), text, "{path}");
        }
        assert_eq!(fs::read_to_string(old.join("notes/b.json")).unwrap(), "old");
        fs::remove_dir_all(dir).unwrap();
    }
}
