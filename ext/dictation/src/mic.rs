//! Sound coming in: microphones and what the computer plays, each as a
//! stream of mono samples.

use std::sync::mpsc::{Receiver, channel};

use cpal::{
    ErrorKind, FromSample, SampleFormat, SizedSample,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};

/// What the capture callback sends.
pub enum Capture {
    Samples(Vec<f32>),
    /// The stream ended: the device went away.
    Lost(String),
}

/// What to record.
#[derive(Clone, Debug, PartialEq)]
pub enum Input {
    /// The microphone with this id, or the system's default one.
    Microphone(Option<String>),
    /// What the computer plays: the other people in a call.
    Computer,
}

/// What `Mic::open` fails with when there is no microphone to open.
pub const NO_MICROPHONE: &str = "No microphone is connected.";

/// The suffix of the source PulseAudio and PipeWire make for each output.
#[cfg(target_os = "linux")]
const MONITOR: &str = ".monitor";

/// An open input. Dropping it stops capture.
pub struct Mic {
    // Before what it reads: fields are dropped in order.
    _stream: cpal::Stream,
    _source: Source,
    pub rate: u32,
    pub samples: Receiver<Capture>,
}

/// (id, name) of each microphone.
pub fn microphones() -> Result<Vec<(String, String)>, String> {
    let devices = cpal::default_host().input_devices().map_err(text)?;
    Ok(devices
        .filter_map(|d| {
            Some((
                d.id().ok()?.to_string(),
                d.description().ok()?.name().to_owned(),
            ))
        })
        .filter(|(id, _)| !is_computer(id))
        .collect())
}

/// Whether what the computer plays can be recorded here.
pub fn can_hear_computer() -> bool {
    // macOS can from 14.6 on, the oldest TinyScribe runs on (nsh.json).
    cfg!(target_os = "macos") || computer(&cpal::default_host()).is_ok()
}

/// What must live as long as a recording of the computer.
#[cfg(target_os = "macos")]
type Source = Option<crate::tap::Tap>;
#[cfg(not(target_os = "macos"))]
type Source = ();

/// Whether a device is what the computer plays, not a microphone.
#[cfg(target_os = "macos")]
fn is_computer(id: &str) -> bool {
    id.contains(crate::tap::PREFIX)
}
#[cfg(target_os = "linux")]
fn is_computer(id: &str) -> bool {
    id.ends_with(MONITOR)
}
/// Windows does not list outputs among its inputs.
#[cfg(windows)]
fn is_computer(_: &str) -> bool {
    false
}

const UNHEARD: &str = "The computer's sound cannot be recorded here.";

#[cfg(target_os = "macos")]
fn computer(host: &cpal::Host) -> Result<(cpal::Device, Source), String> {
    let tap = crate::tap::Tap::new()?;
    let device = host.device_by_id(&cpal::DeviceId::new(host.id(), &tap.uid));
    Ok((device.ok_or(UNHEARD)?, Some(tap)))
}
/// Windows records an output as it is.
#[cfg(windows)]
fn computer(host: &cpal::Host) -> Result<(cpal::Device, Source), String> {
    Ok((host.default_output_device().ok_or(UNHEARD)?, ()))
}
#[cfg(target_os = "linux")]
fn computer(host: &cpal::Host) -> Result<(cpal::Device, Source), String> {
    let find = || {
        let output = host.default_output_device()?.id().ok()?.to_string();
        host.device_by_id(&format!("{output}{MONITOR}").parse().ok()?)
    };
    Ok((find().ok_or(UNHEARD)?, ()))
}

fn microphone(host: &cpal::Host, id: Option<&str>) -> Option<cpal::Device> {
    id.and_then(|id| host.device_by_id(&id.parse().ok()?))
        .or_else(|| {
            // Without a microphone, the default input is an output's monitor.
            let device = host.default_input_device()?;
            (!is_computer(&device.id().ok()?.to_string())).then_some(device)
        })
}

impl Mic {
    pub fn open(input: &Input) -> Result<Mic, String> {
        let host = cpal::default_host();
        let (device, source) = match input {
            Input::Microphone(id) => (
                microphone(&host, id.as_deref()).ok_or(NO_MICROPHONE)?,
                Source::default(),
            ),
            Input::Computer => computer(&host)?,
        };
        let config = if cfg!(windows) && *input == Input::Computer {
            device.default_output_config()
        } else {
            device.default_input_config()
        }
        .map_err(text)?;
        let (rate, format) = (config.sample_rate(), config.sample_format());
        let (stream, samples) = match format {
            SampleFormat::F32 => build::<f32>(&device, config),
            SampleFormat::I16 => build::<i16>(&device, config),
            SampleFormat::I24 => build::<cpal::I24>(&device, config),
            SampleFormat::I32 => build::<i32>(&device, config),
            SampleFormat::U16 => build::<u16>(&device, config),
            SampleFormat::U8 => build::<u8>(&device, config),
            SampleFormat::I8 => build::<i8>(&device, config),
            other => Err(format!("The sample format {other} is not supported.")),
        }?;
        stream.play().map_err(text)?;
        Ok(Mic {
            _stream: stream,
            _source: source,
            rate,
            samples,
        })
    }
}

fn build<T>(
    device: &cpal::Device,
    config: cpal::SupportedStreamConfig,
) -> Result<(cpal::Stream, Receiver<Capture>), String>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let channels = config.channels().max(1);
    // Small pieces: a sound server's default is seconds long, and the text
    // would lag as much. Devices that refuse get their own size.
    let small = cpal::BufferSize::Fixed(config.sample_rate() / 25);
    let config: cpal::StreamConfig = config.into();
    open_stream::<T>(
        device,
        cpal::StreamConfig {
            buffer_size: small,
            ..config
        },
        channels,
    )
    .or_else(|_| open_stream::<T>(device, config, channels))
    .map_err(text)
}

fn open_stream<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    channels: u16,
) -> Result<(cpal::Stream, Receiver<Capture>), cpal::Error>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let (send, receive) = channel();
    let lost = send.clone();
    let stream = device.build_input_stream(
        config,
        move |data: &[T], _: &_| {
            let mono = data
                .chunks_exact(channels.into())
                .map(|f| f.iter().map(|s| s.to_sample::<f32>()).sum::<f32>() / f32::from(channels))
                .collect();
            // Closed once the recording ended; the stream is about to go.
            let _ = send.send(Capture::Samples(mono));
        },
        move |error: cpal::Error| match error.kind() {
            // The stream goes on after these.
            ErrorKind::DeviceChanged | ErrorKind::Xrun | ErrorKind::RealtimeDenied => {
                log::warn!("recording: {error}");
            }
            _ => {
                let _ = lost.send(Capture::Lost(error.to_string()));
            }
        },
        None,
    )?;
    Ok((stream, receive))
}

fn text(error: cpal::Error) -> String {
    format!("The sound could not be recorded: {error}")
}
