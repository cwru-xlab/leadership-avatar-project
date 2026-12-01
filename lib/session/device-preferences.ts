/**
 * The camera and microphone a student picked on the device check
 * (`components/session/DeviceCheck.tsx`, issue #124), remembered on this
 * browser so the live session opens the same devices the student just tested.
 *
 * Preferences are a hint, never a hard constraint: an unplugged device must
 * not turn into a "camera not found" block, so callers pass the id as a plain
 * `deviceId` (ideal), not `{ exact }`. With nothing stored the browser's
 * default device is used, exactly as before this file existed.
 */

const CAMERA_KEY = "la.device.camera";
const MIC_KEY = "la.device.mic";

function read(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (typeof window === "undefined") return;
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // Private mode or storage disabled: the session falls back to defaults.
  }
}

export const getPreferredCameraId = () => read(CAMERA_KEY);
export const getPreferredMicId = () => read(MIC_KEY);
export const setPreferredCameraId = (id: string | null) => write(CAMERA_KEY, id);
export const setPreferredMicId = (id: string | null) => write(MIC_KEY, id);

/** Audio constraints for every push-to-talk `getUserMedia` call. */
export function preferredAudioConstraints(): MediaTrackConstraints | true {
  const id = getPreferredMicId();
  return id ? { deviceId: id } : true;
}
