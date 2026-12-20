import { useCallback, useEffect, useRef, useState } from 'react';
import { SAMPLE_RECIPE, applyConfirmation, frameTimes, type PublicRecipe, type RecipeStatus } from '@andaaz/core';
import { getApi, type Api, type Choice } from './api';
import { openVideo } from './frames';
import { guessContentType, isAudio } from './media';

export type Phase = 'idle' | 'loading' | 'uploading' | 'processing' | 'done' | 'failed';

export interface PipelineState {
  phase: Phase;
  status?: RecipeStatus;
  uploadPct: number;
  /** Frames captured so far while the video is being read. */
  framesDone: number;
  framesTotal: number;
  record?: PublicRecipe;
  error?: string;
  /** Non-fatal message shown with the result (for example: video pictures could not be read). */
  notice?: string;
  /** Local object URL of the chosen file, for instant playback. */
  localVideoUrl?: string;
  isSample?: boolean;
}

const INITIAL: PipelineState = { phase: 'idle', uploadPct: 0, framesDone: 0, framesTotal: 0 };
const POLL_MS = 2000;
const MAX_POLL_ERRORS = 5;
const DEADLINE_MS = 15 * 60 * 1000;
const FRAMES_PER_WINDOW = 4;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function usePipeline() {
  const [state, setState] = useState<PipelineState>(INITIAL);
  const runId = useRef(0);
  const abort = useRef<AbortController>();
  const localUrl = useRef<string>();
  const recipeId = useRef<string>();

  const patch = useCallback((p: Partial<PipelineState>) => setState((s) => ({ ...s, ...p })), []);

  /** Stop any in-flight work (polling, uploads, frame extraction). */
  const cancel = useCallback(() => {
    runId.current++;
    abort.current?.abort();
    abort.current = undefined;
  }, []);

  const reset = useCallback(() => {
    cancel();
    if (localUrl.current) URL.revokeObjectURL(localUrl.current);
    localUrl.current = undefined;
    recipeId.current = undefined;
    setState(INITIAL);
  }, [cancel]);

  useEffect(
    () => () => {
      cancel();
      if (localUrl.current) URL.revokeObjectURL(localUrl.current);
    },
    [cancel],
  );

  const run = useCallback(
    async (file: File) => {
      cancel();
      const me = runId.current;
      const ctrl = new AbortController();
      abort.current = ctrl;
      const alive = () => runId.current === me && !ctrl.signal.aborted;

      try {
        if (localUrl.current) URL.revokeObjectURL(localUrl.current);
        localUrl.current = URL.createObjectURL(file);
        setState({ ...INITIAL, phase: 'uploading', localVideoUrl: localUrl.current });

        const api = await getApi();
        const contentType = guessContentType(file) ?? 'video/mp4';
        const { id, uploadUrl } = await api.createRecipe(file.name, contentType);
        recipeId.current = id;
        await api.upload(uploadUrl, file, contentType, (pct) => alive() && patch({ uploadPct: pct }), ctrl.signal);
        if (!alive()) return;
        await api.start(id);
        if (!alive()) return;
        patch({ phase: 'processing', status: 'uploaded' });

        const deadline = Date.now() + DEADLINE_MS;
        let framesSent = false;
        let errors = 0;

        for (;;) {
          await sleep(POLL_MS * (1 + errors)); // back off after failures
          if (!alive()) return;
          if (Date.now() > deadline) {
            return patch({ phase: 'failed', error: 'This is taking longer than expected. Please try again with a shorter clip.' });
          }

          let record: PublicRecipe;
          try {
            record = await api.get(id);
            errors = 0;
          } catch (err) {
            // One dropped request should not kill a healthy job.
            if (++errors > MAX_POLL_ERRORS) throw err;
            continue;
          }
          if (!alive()) return;
          patch({ record, status: record.status });

          if (record.status === 'done') return patch({ phase: 'done', status: 'done', record });
          if (record.status === 'failed') return patch({ phase: 'failed', error: record.error ?? 'Processing failed.' });

          if (record.status === 'awaiting_frames' && !framesSent) {
            framesSent = true;
            const { windows, failed } = await sendFrames(file, record, api, id, alive, ctrl.signal, (done, total) =>
              patch({ framesDone: done, framesTotal: total }),
            );
            if (!alive()) return;
            if (windows > 0 && failed > 0) {
              patch({
                notice:
                  failed === windows
                    ? "Your browser couldn't read the pictures in this video, so amounts come from what was said only."
                    : "Some moments of the video couldn't be read, so those amounts come from what was said only.",
              });
            }
            await api.framesReady(id);
          }
        }
      } catch (err) {
        if (alive() && !(err instanceof DOMException && err.name === 'AbortError')) {
          patch({ phase: 'failed', error: err instanceof Error ? err.message : String(err) });
        }
      }
    },
    [cancel, patch],
  );

  /** Throws on failure so the caller can show the problem next to the question. */
  const confirm = useCallback(
    async (ingredientId: string, choice: Choice) => {
      if (state.isSample) {
        setState((s) => (s.record?.recipe ? { ...s, record: { ...s.record, recipe: applyConfirmation(s.record.recipe, ingredientId, choice) } } : s));
        return;
      }
      const id = recipeId.current;
      if (!id) return;
      const me = runId.current;
      const api = await getApi();
      await api.confirm(id, ingredientId, choice);
      const record = await api.get(id);
      if (runId.current === me) patch({ record });
    },
    [patch, state.isSample],
  );

  /** Show a fixed example without running the pipeline. Clearly labelled as sample data in the UI. */
  const showSample = useCallback(() => {
    cancel();
    const now = new Date().toISOString();
    setState({
      ...INITIAL,
      phase: 'done',
      status: 'done',
      isSample: true,
      record: { id: 'sample', status: 'done', filename: 'sample', createdAt: now, updatedAt: now, recipe: structuredClone(SAMPLE_RECIPE) },
    });
  }, [cancel]);

  /** Reopen a recipe made earlier (history, or a shared link). */
  const open = useCallback(
    async (id: string) => {
      cancel();
      const me = runId.current;
      if (localUrl.current) URL.revokeObjectURL(localUrl.current);
      localUrl.current = undefined;
      recipeId.current = id;
      setState({ ...INITIAL, phase: 'loading' });
      try {
        const record = await (await getApi()).get(id);
        if (runId.current !== me) return;
        if (record.status === 'done' && record.recipe) return setState({ ...INITIAL, phase: 'done', status: 'done', record });
        const error = record.status === 'failed' ? (record.error ?? 'That recipe failed to process.') : 'That recipe is still being made. Try again in a minute.';
        setState({ ...INITIAL, phase: 'failed', error });
      } catch {
        if (runId.current === me) setState({ ...INITIAL, phase: 'failed', error: 'That recipe could not be found. Recordings and recipes are deleted after 30 days.' });
      }
    },
    [cancel],
  );

  return { state, run, confirm, reset, showSample, open };
}

interface FrameResult {
  windows: number;
  failed: number;
}

/** Capture and upload frames window by window. A window that fails is skipped, never fatal. */
async function sendFrames(
  file: File,
  record: PublicRecipe,
  api: Api,
  id: string,
  alive: () => boolean,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<FrameResult> {
  const windows = record.windows ?? [];
  const total = windows.length * FRAMES_PER_WINDOW;
  onProgress(0, total);
  if (windows.length === 0) return { windows: 0, failed: 0 };
  // Audio has no pictures: do not upload black frames for the model to "read".
  if (isAudio(file)) return { windows: 0, failed: 0 };

  let video;
  try {
    video = await openVideo(file);
  } catch (err) {
    console.warn('Could not open video for frame extraction', err);
    return { windows: windows.length, failed: windows.length };
  }

  let done = 0;
  let failed = 0;
  try {
    for (const w of windows) {
      if (!alive()) break;
      try {
        const frames = await video.capture(frameTimes(w, FRAMES_PER_WINDOW), () => onProgress(++done, total));
        if (frames.length === 0) throw new Error('No frames captured');
        const urls = await api.frameUrls(id, w.id, frames.length);
        await Promise.all(urls.map((url, i) => api.upload(url, frames[i] as Blob, 'image/jpeg', undefined, signal)));
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        console.warn(`Skipping frames for ${w.id}`, err);
        failed++;
      }
    }
  } finally {
    video.close();
  }
  return { windows: windows.length, failed };
}
