//! The speech models: which exist, which are on disk, and downloading them.

use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use flate2::read::GzDecoder;
use serde::Deserialize;
use sha2::{Digest, Sha256};

pub const VAD: &str = "silero_vad.onnx";
pub const LANGUAGE_ID: &str = "tinylid.bin";
pub const PARAGRAPHS: &str = "tinypar.tpar";

/// What a cancelled download fails with; the UI shows no error for it.
pub const CANCELLED: &str = "cancelled";

#[derive(Deserialize)]
pub struct Catalog {
    /// Where the files are, at the revision of the library that reads them.
    source: String,
    /// Needed by every model: voice detection, language detection, paragraphs.
    support: Vec<Remote>,
    pub models: Vec<Entry>,
}

/// A gzipped file to download.
#[derive(Deserialize, Clone)]
pub struct Remote {
    pub file: String,
    pub bytes: u64,
    sha256: String,
}

#[derive(Deserialize)]
pub struct Entry {
    pub id: String,
    #[serde(flatten)]
    remote: Remote,
    pub languages: Vec<Language>,
}

#[derive(Deserialize)]
pub struct Language {
    pub code: String,
    pub name: String,
}

pub static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!("catalog.json")).expect("catalog.json is valid")
});

impl Catalog {
    fn entry(&self, id: &str) -> Result<&Entry, String> {
        self.models
            .iter()
            .find(|m| m.id == id)
            .ok_or_else(|| format!("no model {id:?}"))
    }

    /// The model that recognizes `language`.
    pub fn for_language(&self, language: &str) -> Option<&Entry> {
        self.models
            .iter()
            .find(|m| m.languages.iter().any(|l| l.code == language))
    }

    /// Bytes to download for the whole of a first model.
    pub fn support_bytes(&self) -> u64 {
        self.support.iter().map(|s| s.bytes).sum()
    }
}

impl Entry {
    pub fn bytes(&self) -> u64 {
        self.remote.bytes
    }
}

impl Remote {
    fn unpacked(&self) -> &str {
        self.file.trim_end_matches(".gz")
    }
}

/// The directory the models are kept in.
#[derive(Clone)]
pub struct Store(PathBuf);

impl Store {
    pub fn new(data_dir: &Path) -> Self {
        Self(data_dir.join("models"))
    }

    pub fn path(&self, file: &str) -> PathBuf {
        self.0.join(file)
    }

    pub fn model(&self, id: &str) -> PathBuf {
        self.path(&format!("{id}.tzf"))
    }

    /// The ids of the models ready to use.
    pub fn installed(&self) -> Vec<String> {
        // Files arrive by rename, so one that is there is whole.
        if !CATALOG
            .support
            .iter()
            .all(|s| self.path(s.unpacked()).exists())
        {
            return Vec::new();
        }
        CATALOG
            .models
            .iter()
            .filter(|m| self.model(&m.id).exists())
            .map(|m| m.id.clone())
            .collect()
    }

    /// Downloads a model and what it needs, reporting (received, total).
    pub fn download(&self, id: &str, progress: impl FnMut(u64, u64)) -> Result<(), String> {
        self.get(id, Some(&CATALOG.entry(id)?.remote), progress)
    }

    /// Downloads only what hearing which language is spoken needs.
    pub fn download_support(&self) -> Result<(), String> {
        self.get("support", None, |_, _| {})
    }

    fn get(
        &self,
        id: &str,
        model: Option<&Remote>,
        mut progress: impl FnMut(u64, u64),
    ) -> Result<(), String> {
        let cancel = Cancel::register(id)?;
        fs::create_dir_all(&self.0)
            .map_err(|e| format!("Could not create {}: {e}", self.0.display()))?;
        // The model last: it is what makes the language show as installed.
        let files: Vec<&Remote> = CATALOG
            .support
            .iter()
            .chain(model)
            .filter(|f| !self.path(f.unpacked()).exists())
            .collect();
        let total = files.iter().map(|f| f.bytes).sum();
        let mut before = 0;
        progress(0, total);
        for file in files {
            self.fetch(file, id, &cancel.flag, |n| progress(before + n, total))?;
            before += file.bytes;
        }
        Ok(())
    }

    fn fetch(
        &self,
        remote: &Remote,
        id: &str,
        cancelled: &AtomicBool,
        progress: impl FnMut(u64),
    ) -> Result<(), String> {
        let url = format!("{}{}", CATALOG.source, remote.file);
        let response = ureq::get(&url)
            .call()
            .map_err(|e| format!("Download failed: {e}"))?;
        let body = response.into_body().into_reader();
        // Named after the model too: two downloads may fetch a support file
        // at the same time.
        let part = self.path(&format!("{}.{id}.part", remote.unpacked()));
        let result = unpack(body, remote, &part, cancelled, progress).and_then(|()| {
            fs::rename(&part, self.path(remote.unpacked())).map_err(|e| e.to_string())
        });
        if result.is_err() {
            let _ = fs::remove_file(&part);
        }
        result
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        CATALOG.entry(id)?;
        fs::remove_file(self.model(id)).map_err(|e| format!("Could not remove the language: {e}"))
    }
}

/// Unpacks `body` into `part` while checking the compressed bytes.
fn unpack(
    body: impl Read,
    remote: &Remote,
    part: &Path,
    cancelled: &AtomicBool,
    progress: impl FnMut(u64),
) -> Result<(), String> {
    let source = Source {
        body,
        hash: Sha256::new(),
        received: 0,
        cancelled,
        progress,
    };
    let mut unpacked = GzDecoder::new(source);
    let mut out = File::create(part).map_err(|e| e.to_string())?;
    let copied = std::io::copy(&mut unpacked, &mut out);
    if cancelled.load(Ordering::Relaxed) {
        return Err(CANCELLED.into());
    }
    copied.map_err(|e| format!("Download failed: {e}"))?;
    let mut source = unpacked.into_inner();
    // The decoder may stop before the file's last bytes.
    std::io::copy(&mut source, &mut std::io::sink())
        .map_err(|e| format!("Download failed: {e}"))?;
    let hash: String = source
        .hash
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if hash != remote.sha256 {
        return Err("The downloaded file is damaged. Please try again.".into());
    }
    out.flush()
        .and_then(|()| out.sync_all())
        .map_err(|e| e.to_string())
}

/// The response, hashed and counted as it is read.
struct Source<'a, R, P> {
    body: R,
    hash: Sha256,
    received: u64,
    cancelled: &'a AtomicBool,
    progress: P,
}

impl<R: Read, P: FnMut(u64)> Read for Source<'_, R, P> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        if self.cancelled.load(Ordering::Relaxed) {
            return Err(std::io::Error::other(CANCELLED));
        }
        let n = self.body.read(buffer)?;
        self.hash.update(&buffer[..n]);
        self.received += n as u64;
        (self.progress)(self.received);
        Ok(n)
    }
}

static DOWNLOADS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    LazyLock::new(Default::default);

/// A running download, listed until dropped so it can be cancelled by id.
struct Cancel {
    id: String,
    flag: Arc<AtomicBool>,
}

impl Cancel {
    fn register(id: &str) -> Result<Self, String> {
        let flag = Arc::new(AtomicBool::new(false));
        let mut downloads = DOWNLOADS.lock().unwrap();
        if downloads.contains_key(id) {
            return Err("This language is already downloading.".into());
        }
        downloads.insert(id.to_owned(), flag.clone());
        Ok(Self {
            id: id.to_owned(),
            flag,
        })
    }
}

impl Drop for Cancel {
    fn drop(&mut self) {
        DOWNLOADS.lock().unwrap().remove(&self.id);
    }
}

pub fn cancel(id: &str) {
    if let Some(flag) = DOWNLOADS.lock().unwrap().get(id) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gz(data: &[u8]) -> Vec<u8> {
        let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        e.write_all(data).unwrap();
        e.finish().unwrap()
    }

    fn remote(body: &[u8]) -> Remote {
        let sha256 = Sha256::digest(body)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        Remote {
            file: "x.gz".into(),
            bytes: body.len() as u64,
            sha256,
        }
    }

    fn part(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("tinyscribe-test-{}-{name}", std::process::id()))
    }

    #[test]
    fn every_language_has_one_model() {
        let mut codes: Vec<_> = CATALOG
            .models
            .iter()
            .flat_map(|m| m.languages.iter().map(|l| &l.code))
            .collect();
        let all = codes.len();
        codes.sort();
        codes.dedup();
        assert_eq!(codes.len(), all);
        assert_eq!(CATALOG.for_language("en").unwrap().id, "en-ru-uk");
        for file in [VAD, LANGUAGE_ID, PARAGRAPHS] {
            assert!(
                CATALOG.support.iter().any(|s| s.unpacked() == file),
                "{file}"
            );
        }
    }

    #[test]
    fn unpacks_and_counts_the_whole_body() {
        let body = gz(&[7; 100_000]);
        let (part, mut last) = (part("ok"), 0);
        unpack(
            &body[..],
            &remote(&body),
            &part,
            &AtomicBool::new(false),
            |n| last = n,
        )
        .unwrap();
        assert_eq!(fs::read(&part).unwrap(), [7; 100_000]);
        assert_eq!(last, body.len() as u64);
        fs::remove_file(part).unwrap();
    }

    #[test]
    fn refuses_a_file_that_is_not_the_one_expected() {
        let part = part("bad");
        let error = unpack(
            &gz(b"b")[..],
            &remote(&gz(b"a")),
            &part,
            &AtomicBool::new(false),
            |_| {},
        );
        assert!(error.unwrap_err().contains("damaged"));
        fs::remove_file(part).unwrap();
    }

    #[test]
    fn stops_when_cancelled() {
        let body = gz(b"abc");
        let part = part("cancel");
        let result = unpack(
            &body[..],
            &remote(&body),
            &part,
            &AtomicBool::new(true),
            |_| {},
        );
        assert_eq!(result.unwrap_err(), CANCELLED);
        fs::remove_file(part).unwrap();
    }
}
