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

/// The suffix of the source PulseAudio and PipeWire make for each output.
const MONITOR: &str = ".monitor";

/// An open input. Dropping it stops capture.
pub struct Mic {
    _stream: cpal::Stream,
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
        .filter(|(id, _)| !id.ends_with(MONITOR))
        .collect())
}

/// Whether what the computer plays can be recorded here.
pub fn can_hear_computer() -> bool {
    computer(&cpal::default_host()).is_some()
}

fn computer(host: &cpal::Host) -> Option<cpal::Device> {
    let output = host.default_output_device()?.id().ok()?.to_string();
    host.device_by_id(&format!("{output}{MONITOR}").parse().ok()?)
}

fn microphone(host: &cpal::Host, id: Option<&str>) -> Option<cpal::Device> {
    id.and_then(|id| host.device_by_id(&id.parse().ok()?))
        .or_else(|| {
            // Without a microphone, the default input is an output's monitor.
            let device = host.default_input_device()?;
            (!device.id().ok()?.to_string().ends_with(MONITOR)).then_some(device)
        })
}

impl Mic {
    pub fn open(input: &Input) -> Result<Mic, String> {
        let host = cpal::default_host();
        let device = match input {
            Input::Microphone(id) => {
                microphone(&host, id.as_deref()).ok_or("No microphone is connected.")?
            }
            Input::Computer => {
                computer(&host).ok_or("The computer's sound cannot be recorded here.")?
            }
        };
        let config = device.default_input_config().map_err(text)?;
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
