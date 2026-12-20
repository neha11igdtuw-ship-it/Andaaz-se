import { useRef } from 'react';
import type { RecipeStatus } from '@andaaz/core';
import type { PipelineState } from '../lib/usePipeline';

interface Stage {
  label: string;
  detail: string;
  statuses: Array<RecipeStatus | 'uploading'>;
}

const STAGES: Stage[] = [
  { label: 'Uploading', detail: 'Sending your recording', statuses: ['uploading', 'created', 'uploaded'] },
  { label: 'Listening', detail: 'Turning speech into timed text', statuses: ['transcribing'] },
  { label: 'Finding the guesswork', detail: 'Spotting phrases like “thoda sa”', statuses: ['planning'] },
  { label: 'Reading the recipe', detail: 'Ingredients and steps from what was said', statuses: ['drafting'] },
  { label: 'Watching the video', detail: 'Estimating amounts from key moments', statuses: ['awaiting_frames', 'analyzing'] },
  { label: 'Putting it together', detail: 'Checking amounts against each other', statuses: ['assembling'] },
];

export function Progress({ state }: { state: PipelineState }) {
  const current = state.phase === 'uploading' ? 'uploading' : (state.status ?? 'uploaded');
  const found = STAGES.findIndex((s) => s.statuses.includes(current));
  // An unfamiliar status must not make progress jump backwards.
  const last = useRef(0);
  const activeIndex = found === -1 ? last.current : found;
  last.current = activeIndex;

  const extra = (i: number): string | undefined => {
    if (i === 0 && state.phase === 'uploading') return `${state.uploadPct}%`;
    if (i === 4 && state.status === 'awaiting_frames' && state.framesTotal > 0) return `${state.framesDone}/${state.framesTotal} frames`;
    return undefined;
  };

  return (
    <section className="card">
      <h2>Working on it</h2>
      <p className="sr-only" role="status">
        {STAGES[activeIndex]?.label}
      </p>
      <p className="muted">Usually a minute or two for a short clip. You can leave this tab open.</p>
      <ol className="stages">
        {STAGES.map((s, i) => {
          const state_ = i < activeIndex ? 'done' : i === activeIndex ? 'active' : 'todo';
          return (
            <li key={s.label} className={`stage ${state_}`} aria-current={state_ === 'active' ? 'step' : undefined}>
              <span className="dot" aria-hidden="true">
                {state_ === 'done' ? '✓' : i + 1}
              </span>
              <span className="stage-text">
                <b>{s.label}</b>
                <small>{s.detail}</small>
              </span>
              {state_ === 'active' && extra(i) && <span className="chip">{extra(i)}</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
