//! What the computer plays, on macOS: a tap on the sound of every app, inside
//! a device that `cpal` records like a microphone.
//!
//! `cpal` can tap an output itself, but records the microphone instead when
//! the output has one (a headset), and stays with an output the user leaves.

use std::{
    ffi::CStr,
    ptr::NonNull,
    sync::atomic::{AtomicU32, Ordering},
};

use objc2::{AnyThread, rc::Retained, runtime::AnyObject};
use objc2_core_audio::{
    AudioHardwareCreateAggregateDevice, AudioHardwareCreateProcessTap,
    AudioHardwareDestroyAggregateDevice, AudioHardwareDestroyProcessTap, AudioObjectID,
    CATapDescription, kAudioAggregateDeviceIsPrivateKey, kAudioAggregateDeviceNameKey,
    kAudioAggregateDeviceTapAutoStartKey, kAudioAggregateDeviceTapListKey,
    kAudioAggregateDeviceUIDKey, kAudioSubTapDriftCompensationKey, kAudioSubTapUIDKey,
};
use objc2_core_foundation::CFDictionary;
use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSString};

/// What the ids of these devices start with.
pub const PREFIX: &str = "io.github.dunkbing.TinyScribe.tap.";

/// Recorded until dropped; drop the stream that reads it first.
pub struct Tap {
    tap: AudioObjectID,
    device: AudioObjectID,
    /// The device's id, for `cpal`.
    pub uid: String,
}

impl Tap {
    pub fn new() -> Result<Self, String> {
        static MADE: AtomicU32 = AtomicU32::new(0);
        let made = MADE.fetch_add(1, Ordering::Relaxed);
        let uid = format!("{PREFIX}{}.{made}", std::process::id());

        // SAFETY: plain initializers; no process is left out.
        let description = unsafe {
            let all = CATapDescription::alloc();
            let tap =
                CATapDescription::initStereoGlobalTapButExcludeProcesses(all, &NSArray::new());
            tap.setPrivate(true);
            tap
        };
        let mut tap = 0;
        // SAFETY: `tap` outlives the call.
        check(unsafe { AudioHardwareCreateProcessTap(Some(&description), &mut tap) })?;
        // Dropped on an error below, which destroys the tap; 0 is no device.
        let mut made = Tap {
            tap,
            device: 0,
            uid,
        };

        let yes = NSNumber::new_bool(true);
        // SAFETY: the description is alive.
        let tap_uid = unsafe { description.UUID().UUIDString() };
        let tapped = dictionary(&[
            (kAudioSubTapUIDKey, &tap_uid),
            (kAudioSubTapDriftCompensationKey, &yes),
        ]);
        let settings = dictionary(&[
            (
                kAudioAggregateDeviceNameKey,
                &NSString::from_str("TinyScribe computer audio"),
            ),
            (kAudioAggregateDeviceUIDKey, &NSString::from_str(&made.uid)),
            (kAudioAggregateDeviceIsPrivateKey, &yes),
            (kAudioAggregateDeviceTapAutoStartKey, &yes),
            (
                kAudioAggregateDeviceTapListKey,
                &NSArray::from_retained_slice(&[tapped]),
            ),
        ]);
        // SAFETY: NSDictionary and CFDictionary are the same object, and
        // `made.device` outlives the call.
        check(unsafe {
            let settings = &*Retained::as_ptr(&settings).cast::<CFDictionary>();
            AudioHardwareCreateAggregateDevice(settings, NonNull::from(&mut made.device))
        })?;
        Ok(made)
    }
}

impl Drop for Tap {
    fn drop(&mut self) {
        // SAFETY: both were made by `new` and are destroyed once.
        unsafe {
            if self.device != 0 {
                AudioHardwareDestroyAggregateDevice(self.device);
            }
            AudioHardwareDestroyProcessTap(self.tap);
        }
    }
}

fn dictionary(entries: &[(&CStr, &AnyObject)]) -> Retained<NSDictionary<NSString, AnyObject>> {
    let keys: Vec<_> = entries
        .iter()
        .map(|(key, _)| NSString::from_str(&key.to_string_lossy()))
        .collect();
    let keys: Vec<&NSString> = keys.iter().map(|key| &**key).collect();
    let values: Vec<&AnyObject> = entries.iter().map(|(_, value)| *value).collect();
    NSDictionary::from_slices(&keys, &values)
}

fn check(status: i32) -> Result<(), String> {
    match status {
        0 => Ok(()),
        _ => Err(format!(
            "The computer's sound could not be recorded (error {status})."
        )),
    }
}
