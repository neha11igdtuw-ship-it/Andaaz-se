import { useRef, useState } from 'react';
import { guessContentType } from '../lib/media';

const MAX_MB = 200;

interface Props {
  onFile: (file: File) => void;
  onSample: () => void;
}

export function UploadCard({ onFile, onSample }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string>();

  const accept = (file?: File) => {
    if (!file) return;
    if (!guessContentType(file)) return setError('That file type is not supported. Use an MP4, WebM, MP3, M4A or WAV recording (iPhone .mov files: export or convert to MP4 first).');
    if (file.size > MAX_MB * 1024 * 1024) return setError(`That file is over ${MAX_MB} MB. Try a shorter clip.`);
    setError(undefined);
    onFile(file);
  };

  return (
    <section className="hero">
      <h1>
        <em>“Thoda sa”</em> is not a measurement.
        <br />
        Now it can be a recipe.
      </h1>
      <p className="lede">
        Upload a video of someone cooking and talking in Hindi, English or both. Andaaz Se listens for the vague
        phrases, watches what actually goes into the pan, and writes down a recipe a first-timer can follow.
      </p>

      <div
        className={`drop ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          accept(e.dataTransfer.files[0]);
        }}
      >
        <input ref={input} type="file" accept="video/*,audio/*" hidden onChange={(e) => accept(e.target.files?.[0])} />
        <button className="primary big" aria-describedby="drop-hint" onClick={() => input.current?.click()}>
          Choose a cooking video
        </button>
        <span className="hint" id="drop-hint">or drop it here · up to {MAX_MB} MB · a few minutes works best</span>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>

      <button className="link" onClick={onSample}>
        See an example result (sample data)
      </button>

      <ol className="how">
        <li>
          <b>Listen</b>
          <span>Speech to text, tuned for Hindi and English mixed together.</span>
        </li>
        <li>
          <b>Watch</b>
          <span>Frames from the moments that matter, read against objects of known size.</span>
        </li>
        <li>
          <b>Write</b>
          <span>Amounts with an honest confidence. When unsure, it asks you.</span>
        </li>
      </ol>
    </section>
  );
}
