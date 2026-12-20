import { removeFromHistory, toggleSaved, useHistory } from '../lib/history';

interface Props {
  onOpen: (id: string) => void;
  onNew: () => void;
}

const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function History({ onOpen, onNew }: Props) {
  const items = useHistory();
  const saved = items.filter((i) => i.saved);
  const recent = items.filter((i) => !i.saved);

  if (items.length === 0) {
    return (
      <section className="card notice">
        <h2>No recipes yet</h2>
        <p>Recipes you make on this device show up here, and you can save the ones you like.</p>
        <button className="primary" onClick={onNew}>
          Make a recipe
        </button>
      </section>
    );
  }

  const group = (title: string, list: typeof items) =>
    list.length > 0 && (
      <>
        <h2>{title}</h2>
        <ul className="history">
          {list.map((i) => (
            <li key={i.id}>
              <button className="history-open" onClick={() => onOpen(i.id)}>
                {i.thumb ? <img className="history-thumb" src={i.thumb} alt="" /> : <span className="history-thumb placeholder" aria-hidden="true">अ</span>}
                <span className="history-text">
                <strong>{i.title}</strong>
                <small>{fmt(i.createdAt)} · {i.filename}</small>
                </span>
              </button>
              <button className="link" onClick={() => toggleSaved(i.id)} aria-pressed={i.saved}>
                {i.saved ? '★ Saved' : '☆ Save'}
              </button>
              <button className="link" onClick={() => removeFromHistory(i.id)} aria-label={`Remove ${i.title} from history`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      </>
    );

  return (
    <section className="card">
      <h1 className="recipe-title">My recipes</h1>
      {group('Saved', saved)}
      {group('Recent', recent)}
      <p className="muted small">Kept on this device only. Uploaded videos are deleted from the cloud after 30 days, so older recipes may no longer open.</p>
    </section>
  );
}
