//! A recording's sound on disk: a mono 16 kHz WAV file, all inputs mixed,
//! written as it is heard so that a crash loses at most its last seconds.

use std::{
    collections::VecDeque,
    fs::{File, OpenOptions},
    io::{Seek, SeekFrom, Write},
    path::Path,
};

const RATE: u32 = tinyasr::SAMPLE_RATE;
const HEADER: u64 = 44;
/// Samples written at once: a second.
const STEP: usize = RATE as usize;

pub struct Wave {
    file: File,
    /// What each input sent and is not written yet.
    waiting: Vec<VecDeque<f32>>,
    samples: u64,
}

impl Wave {
    /// Opens `path` to go on `at` seconds into it, making it when needed.
    pub fn open(path: &Path, at: f64, inputs: usize) -> std::io::Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(path)?;
        let samples = (at * f64::from(RATE)) as u64;
        // Cut or filled with silence, so times in the transcript stay right
        // when a part was recorded without keeping the sound.
        file.set_len(HEADER + samples * 2)?;
        file.seek(SeekFrom::End(0))?;
        let mut wave = Self {
            file,
            waiting: vec![VecDeque::new(); inputs],
            samples,
        };
        wave.write_header()?;
        Ok(wave)
    }

    pub fn push(&mut self, input: usize, samples: &[f32]) -> std::io::Result<()> {
        self.waiting[input].extend(samples);
        // Only what every input has sent: they are mixed by time.
        let ready = self.waiting.iter().map(VecDeque::len).min().unwrap_or(0);
        if ready >= STEP {
            self.write(ready)
        } else {
            Ok(())
        }
    }

    pub fn finish(mut self) -> std::io::Result<()> {
        let rest = self.waiting.iter().map(VecDeque::len).max().unwrap_or(0);
        self.write(rest)
    }

    fn write(&mut self, samples: usize) -> std::io::Result<()> {
        let mut bytes = Vec::with_capacity(samples * 2);
        for _ in 0..samples {
            let mixed: f32 = self
                .waiting
                .iter_mut()
                .filter_map(VecDeque::pop_front)
                .sum();
            bytes.extend(((mixed.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
        }
        self.file.write_all(&bytes)?;
        self.samples += samples as u64;
        self.write_header()
    }

    fn write_header(&mut self) -> std::io::Result<()> {
        let data = u32::try_from(self.samples * 2).unwrap_or(u32::MAX - 36);
        let mut h = Vec::with_capacity(HEADER as usize);
        h.extend(b"RIFF");
        h.extend((data + 36).to_le_bytes());
        h.extend(b"WAVEfmt ");
        h.extend(16u32.to_le_bytes());
        h.extend([1, 0, 1, 0]); // PCM, one channel
        h.extend(RATE.to_le_bytes());
        h.extend((RATE * 2).to_le_bytes());
        h.extend([2, 0, 16, 0]); // bytes a frame, bits a sample
        h.extend(b"data");
        h.extend(data.to_le_bytes());
        self.file.seek(SeekFrom::Start(0))?;
        self.file.write_all(&h)?;
        self.file.seek(SeekFrom::End(0))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mixes_inputs_and_goes_on_where_told() {
        let path = std::env::temp_dir().join(format!("tinyscribe-wave-{}.wav", std::process::id()));
        let sample =
            |bytes: &[u8], i: usize| i16::from_le_bytes([bytes[44 + i * 2], bytes[45 + i * 2]]);

        let mut wave = Wave::open(&path, 0.0, 2).unwrap();
        wave.push(0, &[0.25; 20_000]).unwrap();
        wave.push(1, &[0.5; 17_000]).unwrap();
        wave.finish().unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(bytes.len(), 44 + 40_000);
        assert_eq!(bytes[40..44], 40_000u32.to_le_bytes());
        assert_eq!((sample(&bytes, 10), sample(&bytes, 19_000)), (24575, 8191));

        // Two seconds in: past the end, so silence comes between.
        let mut wave = Wave::open(&path, 2.0, 1).unwrap();
        wave.push(0, &[2.0; 10]).unwrap();
        wave.finish().unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(bytes.len(), 44 + 64_020);
        assert_eq!((sample(&bytes, 25_000), sample(&bytes, 32_005)), (0, 32767));
        std::fs::remove_file(path).unwrap();
    }
}
