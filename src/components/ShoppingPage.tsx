import { FormEvent, useEffect, useRef, useState } from 'react';
import type { PageProps, RadarEvent, ShoppingCategory, ShoppingItem } from '../lib/types';
import { profileName } from './PlaceEditor';
import { availableReminder, isMarketTrip, itemBelongsToEvent, marketSelection } from '../lib/market';
import './secondary.css';

type Props = PageProps & { onOpenEvent: (id: string) => void };

const CATEGORIES: { id: ShoppingCategory; label: string }[] = [
  { id: 'casa', label: 'Casa' },
  { id: 'carro', label: 'Carro' },
  { id: 'mercado', label: 'Mercado' },
  { id: 'outros', label: 'Outros' },
];
const PURCHASE_MODES: Record<RadarEvent['purchase_mode'], string> = {
  juntos: 'Comprar juntos',
  buscar: 'Alguém busca',
  pedir: 'Pedir para entregar',
};

interface Draft { name: string; qty: string; note: string; category: ShoppingCategory; }
const emptyDraft = (category: ShoppingCategory = 'mercado'): Draft => ({ name: '', qty: '', note: '', category });

interface Undo { label: string; run: () => Promise<void>; }

function validate(d: Draft): string | null {
  if (!d.name.trim()) return 'Informe o nome do item.';
  if (d.name.trim().length > 160) return 'O nome pode ter até 160 caracteres.';
  if (d.qty.length > 40) return 'A quantidade pode ter até 40 caracteres.';
  if (d.note.length > 300) return 'A observação pode ter até 300 caracteres.';
  return null;
}

const fields = (d: Draft) => ({ name: d.name.trim(), qty: d.qty.trim(), note: d.note.trim(), category: d.category });

function ItemForm({ initial, submitLabel, disabled, showCategory, onSubmit, onCancel, idPrefix }: {
  initial: Draft; submitLabel: string; disabled: boolean; showCategory: boolean; idPrefix: string;
  onSubmit: (d: Draft) => Promise<boolean>; onCancel?: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = validate(draft);
    setError(problem);
    if (problem) return;
    const ok = await onSubmit(draft);
    if (ok) setDraft(emptyDraft(draft.category));
    else setError('Não foi possível salvar. Seus dados continuam no formulário.');
  };
  return (
    <form className="form-grid sec-form sec-shop-form" onSubmit={submit} noValidate>
      <label className="field" htmlFor={`${idPrefix}-name`}>
        Item
        <input id={`${idPrefix}-name`} value={draft.name} maxLength={160} required placeholder="O que falta comprar?" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </label>
      <div className="sec-form-pair">
        <label className="field" htmlFor={`${idPrefix}-qty`}>
          Quantidade (opcional)
          <input id={`${idPrefix}-qty`} value={draft.qty} maxLength={40} placeholder="Ex.: 2" onChange={(e) => setDraft({ ...draft, qty: e.target.value })} />
        </label>
        {showCategory && (
          <label className="field" htmlFor={`${idPrefix}-cat`}>
            Grupo
            <select id={`${idPrefix}-cat`} value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as ShoppingCategory })}>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        )}
      </div>
      <label className="field" htmlFor={`${idPrefix}-note`}>
        Observação (opcional)
        <input id={`${idPrefix}-note`} value={draft.note} maxLength={300} placeholder="Marca, tamanho, onde achar…" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
      </label>
      {error && <p className="sec-error" role="alert">{error}</p>}
      <div className="sec-row-actions">
        <button type="submit" className="button primary sec-touch" disabled={disabled}>{submitLabel}</button>
        {onCancel && <button type="button" className="text-button sec-touch" onClick={onCancel}>Cancelar</button>}
      </div>
    </form>
  );
}

export function ShoppingPage({ snapshot, userId, busy, onSave, onDelete, onError, onOpenEvent }: Props) {
  const [selectedTrip, setSelectedTrip] = useState('');
  const [status, setStatus] = useState('');
  const [boughtView, setBoughtView] = useState(false);
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState<ShoppingItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const timer = useRef<number | undefined>(undefined);
  // Undo closures outlive the render that created them; read the freshest snapshot/onSave at click time.
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const locked = busy || pending;

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const offerUndo = (u: Undo) => {
    window.clearTimeout(timer.current);
    setUndo(u);
    timer.current = window.setTimeout(() => setUndo(null), 10000);
  };

  const run = async (action: () => Promise<void>): Promise<boolean> => {
    setPending(true);
    try {
      await action();
      return true;
    } catch (err) {
      onError(err);
      setStatus('Não foi possível confirmar. A lista ou a ida pode ter mudado; use Atualizar e confira antes de tentar novamente.');
      return false;
    } finally {
      setPending(false);
    }
  };

  const latest = (id: string) => snapshotRef.current.items.find((i) => i.id === id);

  const create = (d: Draft, eventId: string | null) =>
    run(() => onSave('shopping_items', { ...fields(d), event_id: eventId, bought: false, group_id: snapshot.group.id, author_id: userId }));

  const toggle = async (item: ShoppingItem) => {
    const next = !item.bought;
    const ok = await run(() => onSave('shopping_items', { bought: next }, item));
    if (!ok) return;
    offerUndo({
      label: `${item.name}: ${next ? 'marcado como comprado' : 'voltou para a lista'}.`,
      run: async () => {
        const current = latest(item.id);
        if (!current) throw new Error('Este item não existe mais.');
        // Undo only applies to the exact version our toggle produced; anything newer is someone else's change.
        if (current.version !== item.version + 1 || current.bought !== next) {
          throw new Error('O item mudou depois da sua ação. Confira a lista antes de alterar de novo.');
        }
        await onSaveRef.current('shopping_items', { bought: !next }, current);
      },
    });
  };

  const remove = async (item: ShoppingItem) => {
    const ok = await run(() => onDelete('shopping_items', item));
    if (!ok) return;
    setConfirmDelete(null);
    setUndo(null);
    setStatus(`${item.name} foi excluído.`);
  };

  const doUndo = async () => {
    if (!undo) return;
    const u = undo;
    window.clearTimeout(timer.current);
    if (await run(u.run)) setUndo(null);
  };

  const row = (item: ShoppingItem) => {
    if (editing?.id === item.id) {
      const base = editing;
      return (
        <li key={item.id} className="sec-shop-row is-editing">
          {item.version !== base.version && <p className="notice" role="status">Este item mudou em outra sessão. Seu rascunho foi mantido; cancele e reabra para usar a versão atual.</p>}
          <ItemForm
            idPrefix={`edit-${item.id}`}
            initial={{ name: base.name, qty: base.qty, note: base.note, category: base.category }}
            submitLabel="Salvar item"
            disabled={locked}
            showCategory={base.event_id === null && !base.trip_event_id}
            onCancel={() => setEditing(null)}
            onSubmit={async (d) => {
              const ok = await run(() => onSave('shopping_items', fields(d), base));
              if (ok) setEditing(null);
              return ok;
            }}
          />
        </li>
      );
    }
    const detail = [item.qty, item.note].filter(Boolean).join(' · ');
    return (
      <li key={item.id} className="sec-shop-row">
        <button
          type="button"
          className={`sec-check ${item.bought ? 'is-done' : ''}`}
          aria-pressed={item.bought}
          aria-label={`${item.bought ? 'Recolocar na lista' : 'Marcar comprado'}: ${item.name}`}
          onClick={() => toggle(item)}
          disabled={locked}
        >
          {item.bought ? '✓' : ''}
        </button>
        <div className="sec-row-text">
          <strong className={item.bought ? 'sec-struck' : undefined}>{item.name}</strong>
          {detail && <small>{detail}</small>}
          <small>Pedido por {profileName(snapshot, item.author_id)}</small>
        </div>
        <div className="sec-row-actions">
          {availableReminder(item) && <button type="button" className="secondary sec-touch" disabled={locked || !trip}
            aria-label={`Levar nesta ida: ${item.name}`} onClick={() => selectForTrip(item)}>Nesta ida</button>}
          {item.trip_event_id && <button type="button" className="text-button sec-touch" disabled={locked}
            aria-label={`Tirar da ida: ${item.name}`} onClick={async () => {
              if (await run(() => onSave('shopping_items', { trip_event_id: null }, item))) setStatus(`${item.name} voltou aos lembretes, sem ser excluído.`);
            }}>Tirar da ida</button>}
          <button type="button" className="text-button sec-touch" onClick={() => { setEditing(item); setConfirmDelete(null); }} disabled={locked} aria-label={`Editar ${item.name}`}>Editar</button>
          {confirmDelete === item.id ? (
            <>
              <button type="button" className="secondary sec-touch sec-danger" onClick={() => remove(item)} disabled={locked}>Excluir de vez</button>
              <button type="button" className="text-button sec-touch" onClick={() => setConfirmDelete(null)}>Cancelar</button>
            </>
          ) : (
            <button type="button" className="text-button sec-touch" onClick={() => setConfirmDelete(item.id)} disabled={locked} aria-label={`Excluir ${item.name}`}>Excluir</button>
          )}
        </div>
      </li>
    );
  };

  const visible = snapshot.items.filter((i) => i.bought === boughtView);
  const byName = (a: ShoppingItem, b: ShoppingItem) => a.name.localeCompare(b.name, 'pt-BR');
  const trips = snapshot.events.filter(isMarketTrip);
  const trip = trips.find((e) => e.id === selectedTrip) ?? (trips.length === 1 ? trips[0] : undefined);
  const stalled = visible.filter((i) => !i.bought && i.trip_event_id && !trips.some((e) => e.id === i.trip_event_id)).sort(byName);
  const eventIdsWithItems = new Set(snapshot.items.flatMap((i) => [i.event_id, i.trip_event_id]).filter(Boolean));
  const listEvents = snapshot.events.filter((e) => !e.archived && (e.has_list || eventIdsWithItems.has(e.id)));
  const placeTitle = (id: string | null) => snapshot.places.find((p) => p.id === id)?.title;
  async function selectForTrip(item: ShoppingItem) {
    if (!trip) return;
    if (await run(() => onSave('shopping_items', marketSelection(item, trip), item))) {
      setStatus(`${item.name} selecionado para ${trip.title}. O pedido continua sendo de ${profileName(snapshot, item.author_id)}.`);
    }
  }
  const eventList = (e: RadarEvent) => {
    const items = visible.filter((i) => itemBelongsToEvent(i, e.id) && (i.event_id === e.id || !stalled.includes(i))).sort(byName);
    const place = placeTitle(e.place_id);
    return <details key={e.id} className="sec-disclosure sec-trip" open={isMarketTrip(e) || undefined}>
      <summary><span>{e.title}</span><small>{items.length} {items.length === 1 ? 'item' : 'itens'} · {e.status}</small></summary>
      <div className="sec-disclosure-body">
        <p className="sec-small muted">{[place ?? 'Sem lugar', PURCHASE_MODES[e.purchase_mode] ?? PURCHASE_MODES.juntos].join(' · ')}</p>
        {items.length ? <ul className="sec-list sec-shop-list">{items.map(row)}</ul> : <p className="sec-small muted">{boughtView ? 'Nada comprado nesta ida ainda.' : 'Selecione lembretes ou acrescente algo só para esta ida.'}</p>}
        {!boughtView && <details className="sec-disclosure sec-minor"><summary>Adicionar só nesta lista</summary>
          <ItemForm idPrefix={`new-${e.id}`} initial={emptyDraft(e.kind === 'mercado' ? 'mercado' : 'outros')} submitLabel="Adicionar à lista" disabled={locked} showCategory={false} onSubmit={(d) => create(d, e.id)} />
        </details>}
        <button type="button" className="text-button sec-touch" onClick={() => onOpenEvent(e.id)}>Abrir evento ↗</button>
      </div>
    </details>;
  };

  return (
    <div className="sec-page sec-shop-layout">
      <section className="sec-intro">
        <span className="sec-eyebrow">AS PEQUENAS COISAS TAMBÉM CONTAM</span>
        <h1>LEMBREI DA GENTE.</h1>
        <p className="muted">Lembretes compartilhados. Vocês escolhem o que levar em cada ida.</p>
      </section>

      <div className="sec-segments" role="group" aria-label="Mostrar itens">
        <button type="button" className={!boughtView ? 'is-selected' : ''} aria-pressed={!boughtView} onClick={() => setBoughtView(false)}>Falta comprar</button>
        <button type="button" className={boughtView ? 'is-selected' : ''} aria-pressed={boughtView} onClick={() => setBoughtView(true)}>Comprados</button>
      </div>

      {undo && (
        <div className="sec-toast" role="status">
          <span>{undo.label}</span>
          <button type="button" className="secondary sec-touch" onClick={doUndo} disabled={locked}>Desfazer</button>
          <button type="button" className="text-button sec-touch" aria-label="Fechar aviso" onClick={() => setUndo(null)}>×</button>
        </div>
      )}

      {status && <p className="notice" role="status">{status}</p>}
      <section aria-labelledby="sec-loose-title">
        <h2 id="sec-loose-title" className="sec-label">LEMBRETES</h2>
        {!boughtView && <details className="sec-disclosure sec-add-reminder"><summary>Adicionar lembrete</summary>
          <ItemForm idPrefix="new-loose" initial={emptyDraft()} submitLabel="Adicionar item" disabled={locked} showCategory onSubmit={(d) => create(d, null)} />
        </details>}
        {CATEGORIES.map((c) => {
          const items = visible.filter((i) => i.event_id === null && !i.trip_event_id && i.category === c.id).sort(byName);
          return <details key={c.id} className={`sec-disclosure sec-category sec-category-${c.id}`} open={c.id === 'mercado' || undefined}>
            <summary><span>{c.label}</span><small>{items.length} {items.length === 1 ? 'item' : 'itens'}</small></summary>
            <div className="sec-disclosure-body">
              {c.id === 'mercado' && !boughtView && <div className="sec-trip-picker">
                <label className="field">Ida ao mercado
                  <select value={trip?.id ?? ''} onChange={(e) => setSelectedTrip(e.target.value)}>
                    <option value="">Escolher uma ida</option>
                    {trips.map((e) => <option key={e.id} value={e.id}>{e.title}{e.date ? ` · ${e.date.split('-').reverse().join('/')}` : ''}</option>)}
                  </select>
                </label>
                <p className="sec-small muted">{trips.length ? '“Nesta ida” seleciona o mesmo item, sem duplicar o pedido.' : 'Crie um evento Mercado no Radar e ative sua lista para organizar uma ida.'}</p>
              </div>}
              {items.length ? <ul className="sec-list sec-shop-list">{items.map(row)}</ul> : <p className="sec-small muted">{boughtView ? 'Nada comprado aqui ainda.' : 'Nenhum lembrete pendente aqui.'}</p>}
            </div>
          </details>;
        })}
        {stalled.length > 0 && <section className="sec-stalled" aria-labelledby="sec-stalled-title">
          <h3 id="sec-stalled-title">Ainda faltam comprar</h3>
          <p className="sec-small muted">Estes pedidos ficaram em idas encerradas, arquivadas ou com lista desativada. Use “Tirar da ida” para escolher uma nova, sem perder quem pediu.</p>
          <ul className="sec-list sec-shop-list">{stalled.map(row)}</ul>
        </section>}
      </section>

      <section aria-labelledby="sec-market-trips-title">
        <h2 id="sec-market-trips-title" className="sec-label">NESTA IDA AO MERCADO</h2>
        {listEvents.filter(isMarketTrip).map(eventList)}
        {!trips.length && <p className="sec-small muted">As idas aparecem aqui quando tiverem uma lista ativa.</p>}
      </section>
      <details className="sec-disclosure">
        <summary>Listas por evento e idas anteriores</summary>
        <div className="sec-disclosure-body">
          {listEvents.filter((e) => !isMarketTrip(e)).map(eventList)}
          {snapshot.events.filter((e) => e.archived && eventIdsWithItems.has(e.id)).map(eventList)}
          {!listEvents.some((e) => !isMarketTrip(e)) && !snapshot.events.some((e) => e.archived && eventIdsWithItems.has(e.id)) && <p className="sec-small muted">Listas de preparação continuam opcionais dentro de cada evento.</p>}
        </div>
      </details>

      <p className="sec-small muted">Comprou sem querer? O aviso permite desfazer. Nenhum pedido é feito ou enviado ao mercado.</p>
    </div>
  );
}

export default ShoppingPage;
