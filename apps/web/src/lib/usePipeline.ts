import { useCallback, useEffect, useRef, useState } from 'react';
import { SAMPLE_RECIPE, applyConfirmation, frameTimes, type PublicRecipe, type RecipeStatus } from '@andaaz/core';
import { getApi, type Choice } from './api';
import { extractFrames } from './frames';

export type Phase = 'idle' | 'uploading' | 'processing' | 'done' | 'failed';

export interface PipelineState {
  phase: Phase;
  status?: RecipeStatus;
  uploadPct: number;
  /** Frames uploaded so far while the video is being read. */
  framesDone: number;
  framesTotal: number;
  record?: PublicRecipe;
  error?: string;
  /** Local object URL of the chosen file, for instant playback. */
  localVideoUrl?: string;
  isSample?: boolean;
}

const INITIAL: PipelineState = { phase: 'idle', uploadPct: 0, framesDone: 0, framesTotal: 0 };
const POLL_MS = 2000;
const FRAMES_PER_WINDOW = 4;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function usePipeline() {
  const [state, setState] = useState<PipelineState>(INITIAL);
  const runId = useRef(0);
  const localUrl = useRef<string>();
  const recipeId = useRef<string>();

  const patch = useCallback((p: Partial<PipelineState>) => setState((s) => ({ ...s, ...p })), []);

  const reset = useCallback(() => {
    runId.current++;
    if (localUrl.current) URL.revokeObjectURL(localUrl.current);
    localUrl.current = undefined;
    recipeId.current = undefined;
    setState(INITIAL);
  }, []);

  useEffect(() => () => void (localUrl.current && URL.revokeObjectURL(localUrl.current)), []);

  const run = useCallback(
    async (file: File) => {
      const me = ++runId.current;
      const alive = () => runId.current === me;
      try {
        if (localUrl.current) URL.revokeObjectURL(localUrl.current);
        localUrl.current = URL.createObjectURL(file);
        setState({ ...INITIAL, phase: 'uploading', localVideoUrl: localUrl.current });

        const api = await getApi();
        const contentType = file.type || 'video/mp4';
        const { id, uploadUrl } = await api.createRecipe(file.name, contentType);
        recipeId.current = id;
        await api.upload(uploadUrl, file, contentType, (pct) => alive() && patch({ uploadPct: pct }));
        await api.start(id);
        if (!alive()) return;
        patch({ phase: 'processing', status: 'uploaded' });

        let framesSent = false;
        for (;;) {
          await sleep(POLL_MS);
          if (!alive()) return;
          const record = await api.get(id);
          if (!alive()) return;
          patch({ record, status: record.status });

          if (record.status === 'done') return patch({ phase: 'done', status: 'done', record });
          if (record.status === 'failed') return patch({ phase: 'failed', error: record.error ?? 'Processing failed.' });

          if (record.status === 'awaiting_frames' && !framesSent) {
            framesSent = true;
            await sendFrames(file, record, (done, total) => alive() && patch({ framesDone: done, framesTotal: total }), api, id);
            if (!alive()) return;
            await api.framesReady(id);
          }
        }
      } catch (err) {
        if (alive()) patch({ phase: 'failed', error: err instanceof Error ? err.message : String(err) });
      }
    },
    [patch],
  );

  const confirm = useCallback(
    async (ingredientId: string, choice: Choice) => {
      const id = recipeId.current;
      if (state.isSample) {
        setState((s) => (s.record?.recipe ? { ...s, record: { ...s.record, recipe: applyConfirmation(s.record.recipe, ingredientId, choice) } } : s));
        return;
      }
      if (!id) return;
      const api = await getApi();
      await api.confirm(id, ingredientId, choice);
      patch({ record: await api.get(id) });
    },
    [patch, state.isSample],
  );

  /** Show a fixed example without running the pipeline. Clearly labelled as sample data in the UI. */
  const showSample = useCallback(() => {
    runId.current++;
    const now = new Date().toISOString();
    setState({
      ...INITIAL,
      phase: 'done',
      status: 'done',
      isSample: true,
      record: { id: 'sample', status: 'done', filename: 'sample', createdAt: now, updatedAt: now, recipe: structuredClone(SAMPLE_RECIPE) },
    });
  }, []);

  return { state, run, confirm, reset, showSample };
}

async function sendFrames(
  file: File,
  record: PublicRecipe,
  onProgress: (done: number, total: number) => void,
  api: Awaited<ReturnType<typeof getApi>>,
  id: string,
): Promise<void> {
  const windows = record.windows ?? [];
  const total = windows.length * FRAMES_PER_WINDOW;
  let done = 0;
  onProgress(0, total);

  for (const w of windows) {
    try {
      const frames = await extractFrames(file, frameTimes(w, FRAMES_PER_WINDOW));
      if (frames.length === 0) continue;
      const urls = await api.frameUrls(id, w.id, frames.length);
      await Promise.all(urls.map((url, i) => api.upload(url, frames[i] as Blob, 'image/jpeg')));
      done += frames.length;
    } catch (err) {
      // A window we cannot read still produces a recipe: the server falls back to what was said.
      console.warn(`Skipping frames for ${w.id}`, err);
      done += FRAMES_PER_WINDOW;
    }
    onProgress(Math.min(done, total), total);
  }
}
