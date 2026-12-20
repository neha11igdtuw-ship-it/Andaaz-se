import { useEffect, useRef } from 'react';
import { Progress } from './components/Progress';
import { RecipeView } from './components/RecipeView';
import { UploadCard } from './components/UploadCard';
import { usePipeline } from './lib/usePipeline';

export function App() {
  const { state, run, confirm, reset, showSample } = usePipeline();
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);

  // When the screen changes, move focus to it so keyboard and screen-reader users are not dropped on <body>.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.focus();
  }, [state.phase]);

  return (
    <div className="shell">
      <header className="masthead">
        <button className="brand" onClick={reset} aria-label="Andaaz Se, start over">
          <span className="brand-mark" aria-hidden="true">
            अ
          </span>
          <span>
            <strong>Andaaz Se</strong>
            <small>recipes, by estimate</small>
          </span>
        </button>
        {state.phase !== 'idle' && (
          <button className="link" onClick={reset}>
            New recipe
          </button>
        )}
      </header>

      <main ref={main} tabIndex={-1}>
        {state.phase === 'idle' && <UploadCard onFile={run} onSample={showSample} />}
        {(state.phase === 'uploading' || state.phase === 'processing') && <Progress state={state} />}
        {state.phase === 'failed' && (
          <section className="card notice" role="alert">
            <h2>That did not work</h2>
            <p>{state.error}</p>
            <button className="primary" onClick={reset}>
              Try again
            </button>
          </section>
        )}
        {state.phase === 'done' && state.record?.recipe && (
          <RecipeView
            recipe={state.record.recipe}
            videoUrl={state.localVideoUrl ?? state.record.videoUrl}
            isSample={state.isSample}
            notice={state.notice}
            onConfirm={confirm}
          />
        )}
      </main>

      <footer className="foot">
        Quantities are estimates. Always taste as you cook. Recordings are deleted after 30 days.
      </footer>
    </div>
  );
}
