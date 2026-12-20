/**
 * A picture of the finished dish: one frame near the end of the video, shrunk to a small JPEG.
 * Returns undefined when the file has no picture (audio) or the browser cannot decode it.
 */
export function captureThumb(src: string, width = 480): Promise<string | undefined> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const done = (value?: string) => {
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      resolve(value);
    };
    const timer = setTimeout(() => done(undefined), 15_000);

    video.addEventListener('error', () => done(undefined), { once: true });
    video.addEventListener(
      'loadedmetadata',
      () => {
        if (!video.videoWidth || !Number.isFinite(video.duration)) return done(undefined);
        video.currentTime = Math.max(0, video.duration * 0.88);
      },
      { once: true },
    );
    video.addEventListener(
      'seeked',
      () => {
        try {
          const scale = width / video.videoWidth;
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = Math.round(video.videoHeight * scale);
          canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
          done(canvas.toDataURL('image/jpeg', 0.65));
        } catch {
          done(undefined);
        }
      },
      { once: true },
    );
    video.src = src;
  });
}
