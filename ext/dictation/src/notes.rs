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
}
