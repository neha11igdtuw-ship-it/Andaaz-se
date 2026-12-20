/**
 * Extract JPEG frames from a local video file, in the browser.
 * Doing this client-side means no video-processing binaries on the server, and
 * only a handful of small images (not the whole video) are read by the model.
 *
 * Every wait has a timeout: some browsers (notably iOS Safari) never fire
 * `loadeddata`/`seeked` in some situations, and a hang here would leave the
 * whole pipeline waiting for frames forever.
 */

const LOAD_TIMEOUT_MS = 15_000;
const SEEK_TIMEOUT_MS = 8_000;
const SEEK_EPSILON_SEC = 0.01;

function waitFor(video: HTMLVideoElement, event: string, ms: number, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for the video (${what}).`));
    }, ms);
    const ok = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(new Error('This browser could not decode the video.'));
    };
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(event, ok);
      video.removeEventListener('error', fail);
    };
    video.addEventListener(event, ok, { once: true });
    video.addEventListener('error', fail, { once: true });
  });
}

export interface OpenVideo {
  /** Capture one JPEG per requested time (clamped to the video). Calls `onFrame` after each. */
  capture(times: number[], onFrame?: () => void): Promise<Blob[]>;
  close(): void;
}

export interface FrameOptions {
  maxWidth?: number;
  quality?: number;
}

/** Open a video once and reuse the decoder for every window. Throws if there is no readable video track. */
export async function openVideo(file: Blob, { maxWidth = 768, quality = 0.8 }: FrameOptions = {}): Promise<OpenVideo> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  const close = () => {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  };

  try {
    video.src = url;
    video.load();
    await waitFor(video, 'loadedmetadata', LOAD_TIMEOUT_MS, 'metadata');

    if (!video.videoWidth || !video.videoHeight) throw new Error('This file has no video track.');
    if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error('Could not read the length of this video.');
  } catch (err) {
    close();
    throw err;
  }

  const scale = Math.min(1, maxWidth / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    close();
    throw new Error('Canvas is not available.');
  }
  const last = Math.max(0, video.duration - 0.05);

  return {
    close,
    async capture(times, onFrame) {
      const frames: Blob[] = [];
      for (const t of times) {
        const target = Math.min(Math.max(0, t), last);
        // Seeking to where we already are may never fire `seeked`.
        if (Math.abs(video.currentTime - target) > SEEK_EPSILON_SEC) {
          const seeked = waitFor(video, 'seeked', SEEK_TIMEOUT_MS, `seek to ${target.toFixed(1)}s`);
          video.currentTime = target;
          await seeked;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (blob) frames.push(blob);
        onFrame?.();
      }
      return frames;
    },
  };
}
