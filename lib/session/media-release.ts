"use client";

import { useEffect } from "react";

/** Stops every track, so the browser's mic / camera indicator goes out. */
export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Runs `release` when the component unmounts and when the page is hidden for
 * navigation (`pagehide`, which also covers the back/forward cache, where no
 * unmount happens).
 *
 * `getUserMedia` cannot be cancelled, so `release` must also invalidate any
 * request in flight: bump a generation counter there, and have the request stop
 * its own stream if the counter moved while it waited.
 *
 * `release` must be stable (`useCallback`), or it runs on every render.
 */
export function useReleaseMedia(release: () => void): void {
  useEffect(() => {
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("pagehide", release);
      release();
    };
  }, [release]);
}
