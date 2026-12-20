/**
 * Extract JPEG frames from a local video file, in the browser.
 * Doing this client-side means no video-processing binaries on the server, and
 * only a handful of small images (not the whole video) are read by the model.
 */

function once(target: HTMLVideoElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ok = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(new Error('This browser could not decode the video.'));
    };
    const cleanup = () => {
      target.removeEventListener(event, ok);
      target.removeEventListener('error', fail);
    };
    target.addEventListener(event, ok, { once: true });
    target.addEventListener('error', fail, { once: true });
  });
}

export interface FrameOptions {
  maxWidth?: number;
  quality?: number;
}

export async function extractFrames(file: Blob, times: number[], { maxWidth = 768, quality = 0.8 }: FrameOptions = {}): Promise<Blob[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  try {
    video.src = url;
    await once(video, 'loadeddata');

    const scale = Math.min(1, maxWidth / (video.videoWidth || maxWidth));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((video.videoWidth || maxWidth) * scale));
    canvas.height = Math.max(1, Math.round((video.videoHeight || maxWidth * 0.5625) * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available.');

    const frames: Blob[] = [];
    const last = Math.max(0, (video.duration || 0) - 0.05);
    for (const t of times) {
      video.currentTime = Math.min(Math.max(0, t), last);
      await once(video, 'seeked');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob) frames.push(blob);
    }
    return frames;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
