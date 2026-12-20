import { useEffect, useRef, useState } from 'react';
import { History } from './components/History';
import { Progress } from './components/Progress';
import { RecipeView } from './components/RecipeView';
import { UploadCard } from './components/UploadCard';
import { captureThumb } from './lib/thumb';
import { setThumb, toggleSaved, upsertHistory, useHistory } from './lib/history';
import { usePipeline } from './lib/usePipeline';

export function App() {
  const { state, run, confirm, reset, showSample, open } = usePipeline();
  const [view, setView] = useState<'main' | 'history'>('main');
  const history = useHistory();
  const recipeId = state.record?.id;
  const current = history.find((h) => h.id === recipeId);
  const saved = current?.saved ?? false;

  // A shared link (#/r/<id>) opens that recipe.
  useEffect(() => {
    const m = /^#\/r\/([\w-]+)$/.exec(window.location.hash);
    if (m?.[1]) void open(m[1]);
  }, [open]);

  // Keep the address bar shareable, and remember finished recipes on this device.
  useEffect(() => {
    if (state.phase === 'done' && !state.isSample && state.record?.recipe) {
      const { id, filename, createdAt, recipe } = state.record;
      window.history.replaceState(null, '', `#/r/${id}`);
      upsertHistory({ id, title: recipe.title, filename, createdAt });
    }
  }, [state.phase, state.isSample, state.record]);

  // Take a picture of the finished dish from the video we already have in the browser.
  const hasThumb = Boolean(current?.thumb);
  useEffect(() => {
    if (state.phase !== 'done' || state.isSample || !recipeId || hasThumb || !state.localVideoUrl) return;
    let cancelled = false;
    void captureThumb(state.localVideoUrl).then((t) => !cancelled && t && setThumb(recipeId, t));
    return () => {
      cancelled = true;
    };
  }, [state.phase, state.isSample, recipeId, hasThumb, state.localVideoUrl]);

  const newRecipe = () => {
    window.history.replaceState(null, '', window.location.pathname);
    setView('main');
    reset();
  };
  const openFromHistory = (id: string) => {
    setView('main');
    window.history.replaceState(null, '', `#/r/${id}`);
    void open(id);
  };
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
        <button className="brand" onClick={newRecipe} aria-label="Andaaz Se, start over">
          <span className="brand-mark" aria-hidden="true">
            अ
          </span>
          <span>
            <strong>Andaaz Se</strong>
            <small>recipes, by estimate</small>
          </span>
        </button>
        <nav className="topnav">
          <button className="link" onClick={() => setView(view === 'history' ? 'main' : 'history')} aria-pressed={view === 'history'}>
            My recipes{history.length ? ` (${history.length})` : ''}
          </button>
          {(state.phase !== 'idle' || view === 'history') && (
            <button className="link" onClick={newRecipe}>
              New recipe
            </button>
          )}
        </nav>
      </header>

      <main ref={main} tabIndex={-1}>
        {view === 'history' && <History onOpen={openFromHistory} onNew={newRecipe} />}
        {view === 'main' && state.phase === 'loading' && (
          <section className="card notice" role="status">
            <h2>Opening recipe…</h2>
          </section>
        )}
        {view === 'main' && state.phase === 'idle' && <UploadCard onFile={run} onSample={showSample} />}
        {view === 'main' && (state.phase === 'uploading' || state.phase === 'processing') && <Progress state={state} />}
        {view === 'main' && state.phase === 'failed' && (
          <section className="card notice" role="alert">
            <h2>That did not work</h2>
            <p>{state.error}</p>
            <button className="primary" onClick={newRecipe}>
              Try again
            </button>
          </section>
        )}
        {view === 'main' && state.phase === 'done' && state.record?.recipe && (
          <RecipeView
            recipe={state.record.recipe}
            videoUrl={state.localVideoUrl ?? state.record.videoUrl}
            isSample={state.isSample}
            notice={state.notice}
            saved={saved}
            thumb={current?.thumb}
            onToggleSave={() => recipeId && toggleSaved(recipeId)}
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
