import { useRef, useState } from 'react';
import { formatTimestamp, type Confirmation, type Ingredient, type QuantityBasis, type Recipe } from '@andaaz/core';
import type { Choice } from '../lib/api';

const BASIS_LABEL: Record<QuantityBasis, string> = {
  stated: 'Said exactly',
  video: 'Estimated from video',
  lexicon: 'Typical amount',
  user: 'You confirmed',
  unknown: 'Not specified',
};

interface Props {
  recipe: Recipe;
  videoUrl?: string;
  isSample?: boolean;
  notice?: string;
  saved?: boolean;
  thumb?: string;
  onToggleSave?: () => void;
  onConfirm: (ingredientId: string, choice: Choice) => Promise<void>;
}

export function RecipeView({ recipe, videoUrl, isSample, notice, saved, thumb, onToggleSave, onConfirm }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [copied, setCopied] = useState(false);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this link', window.location.href);
    }
  };
  const confirmations = new Map(recipe.confirmations.map((c) => [c.ingredientId, c]));

  const seek = (sec: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = sec;
    void v.play().catch(() => undefined);
  };

  return (
    <div className="recipe-layout">
      {videoUrl && (
        <aside className="video-col">
          <video ref={video} src={videoUrl} controls playsInline preload="metadata" />
          <p className="muted small">Tap any timestamp to jump to that moment.</p>
        </aside>
      )}

      <article className="card recipe">
        {isSample && <p className="sample-flag">Sample data, not from your upload</p>}
        {thumb && <img className="hero" src={thumb} alt={`The finished dish: ${recipe.title}`} />}
        <h1 className="recipe-title">{recipe.title}</h1>

        {!isSample && (
          <div className="toolbar no-print">
            {onToggleSave && (
              <button className="chip" onClick={onToggleSave} aria-pressed={saved}>
                {saved ? '★ Saved' : '☆ Save recipe'}
              </button>
            )}
            <button className="chip" onClick={copyLink}>
              {copied ? 'Link copied' : 'Copy link'}
            </button>
            <button className="chip" onClick={() => window.print()}>
              Print
            </button>
          </div>
        )}

        {notice && <p className="callout">{notice}</p>}

        {recipe.confirmations.length > 0 && (
          <p className="callout">
            {recipe.confirmations.length === 1 ? '1 amount needs' : `${recipe.confirmations.length} amounts need`} your
            call. The cook was vague and the video did not settle it.
          </p>
        )}

        <h2>Ingredients</h2>
        <ul className="ingredients">
          {recipe.ingredients.map((ing) => (
            <IngredientRow key={ing.id} ing={ing} confirmation={confirmations.get(ing.id)} onSeek={videoUrl ? seek : undefined} onConfirm={onConfirm} />
          ))}
        </ul>

        <h2>Method</h2>
        <ol className="steps">
          {recipe.steps.map((s) => (
            <li key={s.index}>
              <div className="step-head">
                <span className="step-n">{s.index}</span>
                <p>{s.text}</p>
                {videoUrl && (
                  <button className="time" onClick={() => seek(s.startSec)} aria-label={`Jump to ${formatTimestamp(s.startSec)}`}>
                    {formatTimestamp(s.startSec)}
                  </button>
                )}
              </div>
              {s.cue && <p className="cue">Look for: {s.cue}</p>}
            </li>
          ))}
        </ol>
      </article>
    </div>
  );
}

function IngredientRow({
  ing,
  confirmation,
  onSeek,
  onConfirm,
}: {
  ing: Ingredient;
  confirmation?: Confirmation;
  onSeek?: (sec: number) => void;
  onConfirm: (id: string, choice: Choice) => Promise<void>;
}) {
  const q = ing.quantity;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const level = q.confidence >= 0.75 ? 'high' : q.confidence >= 0.5 ? 'mid' : 'low';

  const choose = async (choice: Choice) => {
    setBusy(true);
    setFailure(undefined);
    try {
      await onConfirm(ing.id, choice);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'Could not save that. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={`ingredient ${confirmation ? 'asks' : ''}`}>
      <div className="ing-main">
        <span className="ing-name">{ing.name}</span>
        <span className="ing-qty">{q.display}</span>
      </div>
      <div className="ing-meta">
        <span className={`basis basis-${q.basis}`}>{q.basis === 'lexicon' && q.low === null ? 'As the cook said' : BASIS_LABEL[q.basis]}</span>
        {q.basis !== 'unknown' && (
          <span className={`meter ${level}`} role="img" aria-label={`Confidence ${Math.round(q.confidence * 100)} percent`}>
            <i style={{ width: `${Math.round(q.confidence * 100)}%` }} />
          </span>
        )}
        {ing.phrase && onSeek === undefined && <span className="heard">heard “{ing.phrase}”</span>}
        {ing.phrase && onSeek !== undefined && (
          <button className="heard linkish" onClick={() => onSeek(ing.atSec)}>
            heard “{ing.phrase}” · {formatTimestamp(ing.atSec)}
          </button>
        )}
      </div>

      {confirmation && (
        <div className="ask" role="group" aria-label={confirmation.question}>
          <p>{confirmation.question}</p>
          <div className="options">
            {confirmation.options.map((o) => (
              <button key={o.label} className="option" disabled={busy} onClick={() => choose({ low: o.low, high: o.high, unit: o.unit })}>
                {o.label}
              </button>
            ))}
          </div>
          {failure && (
            <p className="error" role="alert">
              {failure}
            </p>
          )}
        </div>
      )}
    </li>
  );
}
