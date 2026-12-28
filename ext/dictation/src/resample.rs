//! Streaming resampler: the microphone's rate to the recognizer's 16 kHz.
//!
//! A windowed-sinc low-pass evaluated at the output's sample times, with one
//! precomputed filter per phase (48 kHz has 1 phase, 44.1 kHz has 160).

const OUT: usize = tinyasr::SAMPLE_RATE as usize;
/// Zero crossings of the sinc on each side.
const ZEROS: usize = 16;

pub struct Resampler {
    /// Input samples per `den` output samples, reduced.
    num: usize,
    den: usize,
    /// `den` filters of `taps` coefficients.
    filters: Vec<f32>,
    taps: usize,
    /// Input not consumed yet, starting with the next output's first tap.
    buffer: Vec<f32>,
    phase: usize,
}

impl Resampler {
    pub fn new(rate: u32) -> Self {
        let rate = rate as usize;
        let gcd = gcd(rate, OUT);
        let (num, den) = (rate / gcd, OUT / gcd);
        // Cut off below the lower of the two Nyquist frequencies.
        let cutoff = (OUT as f64 / rate as f64).min(1.0) * 0.95;
        let half = (ZEROS as f64 / cutoff).ceil() as usize;
        let taps = 2 * half;
        let mut filters = Vec::with_capacity(den * taps);
        for phase in 0..den {
            let center = (half - 1) as f64 + phase as f64 / den as f64;
            let start = filters.len();
            for i in 0..taps {
                let x = i as f64 - center;
                let window = 0.5 + 0.5 * (std::f64::consts::PI * x / half as f64).cos();
                let window = if x.abs() < half as f64 { window } else { 0.0 };
                filters.push((sinc(x * cutoff) * cutoff * window) as f32);
            }
            // Unity gain at 0 Hz in every phase.
            let sum: f32 = filters[start..].iter().sum();
            filters[start..].iter_mut().for_each(|c| *c /= sum);
        }
        Self {
            num,
            den,
            filters,
            taps,
            // Silence before the first sample, so output starts with it.
            buffer: vec![0.0; half - 1],
            phase: 0,
        }
    }

    /// Resamples `input`, appending to `out`.
    pub fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if self.num == self.den {
            out.extend_from_slice(input);
            return;
        }
        self.buffer.extend_from_slice(input);
        let mut at = 0;
        while at + self.taps <= self.buffer.len() {
            let filter = &self.filters[self.phase * self.taps..][..self.taps];
            let samples = &self.buffer[at..][..self.taps];
            out.push(filter.iter().zip(samples).map(|(c, s)| c * s).sum());
            self.phase += self.num;
            at += self.phase / self.den;
            self.phase %= self.den;
        }
        self.buffer.drain(..at.min(self.buffer.len()));
    }
}

fn sinc(x: f64) -> f64 {
    let x = std::f64::consts::PI * x;
    if x.abs() < 1e-9 { 1.0 } else { x.sin() / x }
}

fn gcd(a: usize, b: usize) -> usize {
    if b == 0 { a } else { gcd(b, a % b) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(rate: u32, hz: f32, seconds: f32) -> Vec<f32> {
        (0..(rate as f32 * seconds) as usize)
            .map(|i| (i as f32 / rate as f32 * hz * std::f32::consts::TAU).sin())
            .collect()
    }

    fn resample(rate: u32, input: &[f32], chunk: usize) -> Vec<f32> {
        let (mut r, mut out) = (Resampler::new(rate), Vec::new());
        input.chunks(chunk).for_each(|c| r.push(c, &mut out));
        out
    }

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|s| s * s).sum::<f32>() / x.len() as f32).sqrt()
    }

    #[test]
    fn keeps_speech_frequencies_at_every_common_rate() {
        for rate in [8_000, 16_000, 22_050, 24_000, 44_100, 48_000, 96_000] {
            let out = resample(rate, &tone(rate, 440.0, 1.0), 480);
            let want = tone(16_000, 440.0, 1.0);
            assert!(out.len().abs_diff(16_000) < 100, "{rate}: {}", out.len());
            let error: Vec<f32> = out[200..15_000]
                .iter()
                .zip(&want[200..])
                .map(|(a, b)| a - b)
                .collect();
            assert!(rms(&error) < 0.01, "{rate}: error {}", rms(&error));
        }
    }

    #[test]
    fn removes_what_16_khz_cannot_hold() {
        let out = resample(48_000, &tone(48_000, 11_000.0, 1.0), 480);
        assert!(rms(&out[200..15_000]) < 0.01);
    }

    #[test]
    fn chunk_sizes_do_not_change_the_result() {
        let input = tone(44_100, 300.0, 0.5);
        assert_eq!(resample(44_100, &input, 7), resample(44_100, &input, 4096));
    }
}
