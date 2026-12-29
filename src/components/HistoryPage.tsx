import { useState } from 'react';
import type { PageProps, RadarEvent } from '../lib/types';
import { dateLabel } from '../lib/domain';
import './secondary.css';
import { PetNote } from './Pets';

type Props = PageProps & { onOpenEvent: (id: string) => void };

function spDay(timestamp: string | null): string | null {
  if (!timestamp) return null;
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function HistoryPage({ snapshot, busy, onSave, onError, onOpenEvent }: Props) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);

  const nameOf = (id: string | null) => (id ? snapshot.profiles.find((p) => p.user_id === id)?.display_name || 'Alguém do casal' : null);
  const placeOf = (id: string | null) => snapshot.places.find((p) => p.id === id)?.title ?? 'Sem lugar';

  const done = snapshot.events
    .filter((e) => e.status === 'Fizemos' && !e.archived)
    .sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''));
  const archived = snapshot.events
    .filter((e) => e.archived)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  const reopen = async (ev: RadarEvent) => {
    const status = ev.status === 'Fizemos' ? ev.previous_status ?? 'Ideia' : ev.status;
    setPendingId(ev.id);
    setFailedId(null);
    try {
      await onSave('events', { status, archived: false }, ev);
    } catch (err) {
      setFailedId(ev.id);
      onError(err);
    } finally {
      setPendingId(null);
    }
  };

  const card = (ev: RadarEvent) => {
    const completed = spDay(ev.completed_at);
    const by = nameOf(ev.completed_by);
    const comments = snapshot.comments
      .filter((c) => c.event_id === ev.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .slice(-3);
    const target = ev.status === 'Fizemos' ? ev.previous_status ?? 'Ideia' : ev.status;
    return (
      <article key={ev.id} className="sec-card sec-history-card" aria-labelledby={`sec-hist-${ev.id}`}>
        <span className={ev.archived ? 'sec-tag sec-tag-archived' : 'sec-tag'}>
          {ev.archived ? `ARQUIVADO · ${ev.status.toUpperCase()}` : '✓ FIZEMOS'}
          {completed ? ` · ${dateLabel(completed)}` : ''}
          {by ? ` · por ${by}` : ''}
        </span>
        <h3 id={`sec-hist-${ev.id}`}>{ev.title}</h3>
        <p className="sec-small muted">{placeOf(ev.place_id)}{ev.date ? ` · ${dateLabel(ev.date)}${ev.time ? ` ${ev.time}` : ''}` : ''}</p>
        {comments.length > 0 && (
          <ol className="sec-list sec-comments" aria-label={`Últimos comentários de ${ev.title}`}>
            {comments.map((c) => (
              <li key={c.id}>
                <small className="sec-peach">{nameOf(c.author_id)}</small>
                <p>{c.text}</p>
              </li>
            ))}
          </ol>
        )}
        {failedId === ev.id && <p className="sec-error" role="alert">Não foi possível reabrir. O evento continua como estava.</p>}
        <div className="sec-row-actions">
          <button type="button" className="text-button sec-touch" onClick={() => onOpenEvent(ev.id)}>Abrir evento e conversa ↗</button>
          <button type="button" className="secondary sec-touch" onClick={() => reopen(ev)} disabled={busy || pendingId !== null} aria-label={`Reabrir ${ev.title} como ${target}`}>
            {pendingId === ev.id ? 'Reabrindo…' : `Reabrir como ${target}`}
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="sec-page sec-history-layout">
      <section className="sec-intro">
        <span className="sec-eyebrow">O QUE JÁ VIROU LEMBRANÇA</span>
        <h1>A GENTE VIVEU ISSO.</h1>
        <p className="muted">Sem troféus ou placares. Só histórias que merecem ficar. Reabrir não apaga conversa, lista nem dados do evento.</p>
      </section>

      <section aria-labelledby="sec-done-title">
        <h2 id="sec-done-title" className="sec-label">FIZEMOS</h2>
        {done.length ? done.map(card) : <PetNote pet="orion"><p className="muted">Quando marcarem um evento como Fizemos, ele aparece aqui.</p></PetNote>}
      </section>

      <section aria-labelledby="sec-archived-title">
        <h2 id="sec-archived-title" className="sec-label">ARQUIVADOS</h2>
        {archived.length ? archived.map(card) : <p className="muted">Nenhum evento arquivado.</p>}
      </section>
    </div>
  );
}

export default HistoryPage;
