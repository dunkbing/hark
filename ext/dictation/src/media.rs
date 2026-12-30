//! Audio and video files as the recognizer hears them: mono, at its rate.

use std::{fs::File, path::Path};

use symphonia::core::{
    codecs::{
        audio::{AudioDecoder, AudioDecoderOptions},
        registry::CodecRegistry,
    },
    errors::Error,
    formats::{FormatReader, Track, TrackType, probe::Hint},
    io::MediaSourceStream,
};

use crate::resample::Resampler;

/// Samples given out at once: about a second.
const STEP: usize = tinyasr::SAMPLE_RATE as usize;

/// A file's first sound track that can be decoded.
pub struct Media {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track: u32,
    /// How long the file says it is.
    pub seconds: Option<f64>,
    resampler: Option<(u32, Resampler)>,
    interleaved: Vec<f32>,
    decoded: bool,
}

impl Media {
    pub fn open(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("The file could not be opened: {e}"))?;
        let mut hint = Hint::new();
        if let Some(extension) = path.extension().and_then(|e| e.to_str()) {
            hint.with_extension(extension);
        }
        let format = symphonia::default::get_probe()
            .probe(
                &hint,
                MediaSourceStream::new(Box::new(file), Default::default()),
                Default::default(),
                Default::default(),
            )
            .map_err(|_| "TinyScribe cannot read this kind of file.")?;

        let mut codecs = CodecRegistry::new();
        symphonia::default::register_enabled_codecs(&mut codecs);
        codecs.register_audio_decoder::<symphonia_adapter_libopus::OpusDecoder>();
        let decoder = |track: &Track| {
            let params = track.codec_params.as_ref()?.audio()?;
            let decoder = codecs
                .make_audio_decoder(params, &AudioDecoderOptions::default())
                .ok()?;
            Some((track.id, seconds(track), decoder))
        };
        let main = format.default_track(TrackType::Audio);
        let mut sound = main
            .into_iter()
            .chain(format.tracks())
            .filter(|t| t.codec_params.as_ref().is_some_and(|p| p.audio().is_some()))
            .peekable();
        if sound.peek().is_none() {
            return Err("There is no sound in this file that TinyScribe can read.".into());
        }
        let (track, seconds, decoder) = sound
            .find_map(decoder)
            .ok_or("TinyScribe cannot read the sound in this file.")?;
        Ok(Self {
            format,
            decoder,
            track,
            seconds,
            resampler: None,
            interleaved: Vec::new(),
            decoded: false,
        })
    }

    /// The next second or so, or `None` at the end.
    pub fn next(&mut self) -> Result<Option<Vec<f32>>, String> {
        let mut out = Vec::new();
        while out.len() < STEP {
            let packet = match self.format.next_packet() {
                Ok(Some(packet)) => packet,
                // A file cut short ends where it was cut.
                Ok(None) | Err(Error::IoError(_)) => break,
                Err(Error::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(e) if self.decoded => {
                    log::warn!("the file is damaged from here: {e}");
                    break;
                }
                Err(e) => return Err(format!("The file is damaged: {e}")),
            };
            if packet.track_id != self.track {
                continue;
            }
            let sound = match self.decoder.decode(&packet) {
                Ok(sound) => sound,
                // One bad packet is a click, not the end.
                Err(Error::DecodeError(_) | Error::IoError(_)) => continue,
                Err(e) => return Err(format!("The sound could not be read: {e}")),
            };
            let (rate, channels) = (sound.spec().rate(), sound.spec().channels().count().max(1));
            sound.copy_to_vec_interleaved(&mut self.interleaved);
            let mono: Vec<f32> = self
                .interleaved
                .chunks_exact(channels)
                .map(|frame| frame.iter().sum::<f32>() / channels as f32)
                .collect();
            if self.resampler.as_ref().is_none_or(|(r, _)| *r != rate) {
                self.resampler = Some((rate, Resampler::new(rate)));
            }
            let (_, resampler) = self.resampler.as_mut().expect("made above");
            resampler.push(&mono, &mut out);
            self.decoded = true;
        }
        if !self.decoded {
            return Err("There is no sound in this file that TinyScribe can read.".into());
        }
        Ok((!out.is_empty()).then_some(out))
    }
}

fn seconds(track: &Track) -> Option<f64> {
    let time = track.time_base?.calc_duration(track.duration?)?;
    Some(time.as_secs_f64()).filter(|s| *s > 0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str) -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/media")
            .join(name)
    }

    /// Every file holds the same two seconds of a 440 Hz tone.
    #[test]
    fn reads_common_audio_and_video_files() {
        for name in [
            "tone.mp3",
            "tone.m4a",
            "tone.flac",
            "tone.ogg",
            "tone.opus",
            "tone.wav",
            "tone.mp4",
            "tone.mkv",
            "tone.webm",
        ] {
            let mut media = Media::open(&file(name)).unwrap_or_else(|e| panic!("{name}: {e}"));
            let mut sound = Vec::new();
            while let Some(more) = media.next().unwrap() {
                sound.extend(more);
            }
            let seconds = sound.len() as f64 / STEP as f64;
            assert!((seconds - 2.0).abs() < 0.15, "{name}: {seconds} s");
            let middle = &sound[STEP / 2..STEP * 3 / 2];
            let crossings = middle.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0);
            assert!(crossings.count().abs_diff(440) <= 3, "{name}: wrong pitch");
            if let Some(said) = media.seconds {
                assert!((said - 2.0).abs() < 0.2, "{name}: says {said} s");
            }
        }
    }

    #[test]
    fn refuses_what_has_no_sound() {
        for name in ["silent.mp4", "../../src/media.rs", "missing.mp3"] {
            let error = Media::open(&file(name)).and_then(|mut m| m.next());
            assert!(error.is_err(), "{name}");
        }
    }
}
