//! AirPods head tracking.
//!
//! macOS exposes the head orientation of motion-capable headphones (AirPods
//! Pro, AirPods Max, AirPods 3rd and 4th generation) through
//! `CMHeadphoneMotionManager`. This module starts and stops it and forwards
//! every sample to the webview as a `headtrack://pose` event, in degrees.
//! What to do with the pose — steering the gimbal — lives in the frontend,
//! next to the rest of the gimbal control.
//!
//! The first start shows macOS's Motion & Fitness prompt, worded by
//! `NSMotionUsageDescription` in Info.plist. Headphones in "hands-free" mode,
//! because they are also the selected microphone, send no motion at all; the
//! frontend says so when samples do not arrive.
//!
//! macOS reads that wording from the app it holds responsible for us. Started
//! from a terminal, as `tauri dev` is, that is the terminal, and when it has no
//! such wording macOS kills this process instead of asking. So that is checked
//! before the first start.

use serde::Serialize;
use tauri::{AppHandle, Runtime};

/// The event every sample is emitted as.
pub const POSE_EVENT: &str = "headtrack://pose";

/// One head orientation, in degrees, in CoreMotion's convention: positive yaw
/// is turning left, positive pitch is looking up, positive roll is tilting
/// the head to the right.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct HeadPose {
    pub yaw: f64,
    pub pitch: f64,
    pub roll: f64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadTrackingStatus {
    /// This platform has a headphone motion API at all (macOS only).
    pub supported: bool,
    /// Motion & Fitness permission: "notDetermined", "restricted", "denied"
    /// or "authorized".
    pub authorization: String,
    /// Updates are running.
    pub active: bool,
}

pub(crate) fn authorization_name(raw: isize) -> &'static str {
    match raw {
        0 => "notDetermined",
        1 => "restricted",
        2 => "denied",
        3 => "authorized",
        _ => "unknown",
    }
}

/// The innermost app bundle an executable sits in.
#[cfg(any(target_os = "macos", test))]
fn enclosing_app(executable: &std::path::Path) -> Option<&std::path::Path> {
    executable
        .ancestors()
        .find(|path| path.extension().is_some_and(|extension| extension == "app"))
}

#[cfg(target_os = "macos")]
const CANNOT_ASK: &str = "Head tracking is not available in this local development run. Open the \
                          installed app to use it.";

const RADIANS_TO_DEGREES: f64 = 180.0 / std::f64::consts::PI;

pub(crate) fn pose_from_radians(yaw: f64, pitch: f64, roll: f64) -> HeadPose {
    HeadPose {
        yaw: yaw * RADIANS_TO_DEGREES,
        pitch: pitch * RADIANS_TO_DEGREES,
        roll: roll * RADIANS_TO_DEGREES,
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{
        authorization_name, enclosing_app, pose_from_radians, HeadTrackingStatus, CANNOT_ASK,
        POSE_EVENT,
    };
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2_core_motion::{CMAuthorizationStatus, CMDeviceMotion, CMHeadphoneMotionManager};
    use objc2_foundation::{NSBundle, NSError, NSOperationQueue, NSString};
    use std::ffi::{c_char, c_int, c_void, CStr, OsStr};
    use std::os::unix::ffi::OsStrExt;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use tauri::{AppHandle, Emitter, Runtime};

    struct Running {
        manager: Retained<CMHeadphoneMotionManager>,
        // Kept so the queue outlives the updates it delivers
        _queue: Retained<NSOperationQueue>,
    }

    // SAFETY: CMHeadphoneMotionManager and NSOperationQueue are thread-safe
    // Objective-C objects; the mutex below serialises our own use of them.
    unsafe impl Send for Running {}

    static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

    extern "C" {
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
        fn proc_pidpath(pid: c_int, buffer: *mut c_void, size: u32) -> c_int;
    }

    /// `RTLD_DEFAULT` on macOS.
    const ANY_LIBRARY: *mut c_void = -2isize as *mut c_void;
    /// `PROC_PIDPATHINFO_MAXSIZE`.
    const PATH_MAX_BYTES: usize = 4096;

    /// The executable macOS holds responsible for this process, when that is
    /// another one. `None` too when macOS does not say.
    fn responsible_executable() -> Option<PathBuf> {
        const NAME: &CStr = c"responsibility_get_pid_responsible_for_pid";
        // SAFETY: the name is NUL-terminated. The function is not in the public
        // headers, hence the lookup; it takes a pid and returns one.
        let pid = unsafe {
            let found = dlsym(ANY_LIBRARY, NAME.as_ptr());
            if found.is_null() {
                return None;
            }
            let responsible_for: extern "C" fn(c_int) -> c_int = std::mem::transmute(found);
            responsible_for(std::process::id() as c_int)
        };
        if pid <= 0 || pid as u32 == std::process::id() {
            return None;
        }
        let mut path = [0u8; PATH_MAX_BYTES];
        // SAFETY: the buffer is as long as the size passed with it.
        let length = unsafe { proc_pidpath(pid, path.as_mut_ptr().cast(), PATH_MAX_BYTES as u32) };
        let path = path.get(..usize::try_from(length).ok()?)?;
        (!path.is_empty()).then(|| PathBuf::from(OsStr::from_bytes(path)))
    }

    /// Whether macOS would kill us for asking for Motion access, because the app
    /// that started us does not explain why it wants it.
    fn launcher_cannot_ask() -> bool {
        let Some(executable) = responsible_executable() else {
            return false;
        };
        let app = enclosing_app(&executable).unwrap_or(&executable);
        NSBundle::bundleWithPath(&NSString::from_str(&app.to_string_lossy()))
            .and_then(|bundle| {
                bundle.objectForInfoDictionaryKey(&NSString::from_str("NSMotionUsageDescription"))
            })
            .is_none()
    }

    fn authorization() -> String {
        let raw = unsafe { CMHeadphoneMotionManager::authorizationStatus() };
        authorization_name(raw.0).to_string()
    }

    pub fn status() -> HeadTrackingStatus {
        let active = RUNNING.lock().unwrap().is_some();
        HeadTrackingStatus {
            supported: true,
            authorization: authorization(),
            active,
        }
    }

    pub fn start<R: Runtime>(app: AppHandle<R>) -> Result<HeadTrackingStatus, String> {
        let mut running = RUNNING.lock().unwrap();
        if running.is_none() {
            let undecided = unsafe { CMHeadphoneMotionManager::authorizationStatus() }
                == CMAuthorizationStatus::NotDetermined;
            if undecided && launcher_cannot_ask() {
                return Err(CANNOT_ASK.into());
            }
            let manager = unsafe { CMHeadphoneMotionManager::new() };
            if !unsafe { manager.isDeviceMotionAvailable() } {
                return Err("This Mac does not support headphone motion.".into());
            }
            let queue = NSOperationQueue::new();
            let handler = RcBlock::new(move |motion: *mut CMDeviceMotion, _error: *mut NSError| {
                // SAFETY: CoreMotion passes either null or a valid object for
                // the duration of the call.
                let Some(motion) = (unsafe { motion.as_ref() }) else {
                    return;
                };
                let attitude = unsafe { motion.attitude() };
                let pose =
                    unsafe { pose_from_radians(attitude.yaw(), attitude.pitch(), attitude.roll()) };
                let _ = app.emit(POSE_EVENT, pose);
            });
            // CoreMotion copies the handler block, so ours can go out of scope.
            unsafe {
                manager
                    .startDeviceMotionUpdatesToQueue_withHandler(&queue, RcBlock::as_ptr(&handler));
            }
            running.replace(Running {
                manager,
                _queue: queue,
            });
        }
        drop(running);
        Ok(status())
    }

    pub fn stop() {
        if let Some(running) = RUNNING.lock().unwrap().take() {
            unsafe { running.manager.stopDeviceMotionUpdates() };
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::HeadTrackingStatus;
    use tauri::{AppHandle, Runtime};

    pub fn status() -> HeadTrackingStatus {
        HeadTrackingStatus {
            supported: false,
            authorization: "unknown".into(),
            active: false,
        }
    }

    pub fn start<R: Runtime>(_app: AppHandle<R>) -> Result<HeadTrackingStatus, String> {
        Err("Head tracking needs macOS.".into())
    }

    pub fn stop() {}
}

#[tauri::command]
pub async fn luna_headtrack_start<R: Runtime>(
    app: AppHandle<R>,
) -> Result<HeadTrackingStatus, String> {
    platform::start(app)
}

#[tauri::command]
pub async fn luna_headtrack_stop() -> Result<(), String> {
    platform::stop();
    Ok(())
}

#[tauri::command]
pub async fn luna_headtrack_status() -> Result<HeadTrackingStatus, String> {
    Ok(platform::status())
}

/// Stops updates as the app quits, so the headphones' sensors can idle.
pub fn shutdown() {
    platform::stop();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pose_is_reported_in_degrees() {
        let pose = pose_from_radians(
            std::f64::consts::FRAC_PI_2,
            -std::f64::consts::FRAC_PI_4,
            0.0,
        );
        assert!((pose.yaw - 90.0).abs() < 1e-9);
        assert!((pose.pitch + 45.0).abs() < 1e-9);
        assert_eq!(pose.roll, 0.0);
    }

    #[test]
    fn authorization_names_match_core_motion() {
        assert_eq!(authorization_name(0), "notDetermined");
        assert_eq!(authorization_name(1), "restricted");
        assert_eq!(authorization_name(2), "denied");
        assert_eq!(authorization_name(3), "authorized");
        assert_eq!(authorization_name(42), "unknown");
    }

    #[test]
    fn finds_the_app_an_executable_belongs_to() {
        use std::path::Path;
        assert_eq!(
            enclosing_app(Path::new(
                "/A/Outer.app/Helpers/My Term.app/Contents/MacOS/term"
            )),
            Some(Path::new("/A/Outer.app/Helpers/My Term.app"))
        );
        assert_eq!(enclosing_app(Path::new("/usr/sbin/sshd")), None);
    }

    #[test]
    fn status_serialises_for_the_webview() {
        let status = HeadTrackingStatus {
            supported: true,
            authorization: "authorized".into(),
            active: false,
        };
        let json = serde_json::to_string(&status).unwrap();
        assert_eq!(
            json,
            r#"{"supported":true,"authorization":"authorized","active":false}"#
        );
    }
}
