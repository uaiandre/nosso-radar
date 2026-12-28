import { FormEvent, useEffect, useRef, useState } from 'react';
import type { PageProps, RadarEvent, ShoppingCategory, ShoppingItem } from '../lib/types';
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
  if (d.note.length > 500) return 'A observação pode ter até 500 caracteres.';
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
        <input id={`${idPrefix}-note`} value={draft.note} maxLength={500} placeholder="Marca, tamanho, onde achar…" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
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
    offerUndo({
      label: `${item.name} foi excluído.`,
      run: () => onSaveRef.current('shopping_items', {
        name: item.name, qty: item.qty, note: item.note, category: item.category, event_id: item.event_id,
        bought: item.bought, group_id: snapshotRef.current.group.id, author_id: userId,
      }),
    });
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
          <ItemForm
            idPrefix={`edit-${item.id}`}
            initial={{ name: base.name, qty: base.qty, note: base.note, category: base.category }}
            submitLabel="Salvar item"
            disabled={locked}
            showCategory={base.event_id === null}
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
        </div>
        <div className="sec-row-actions">
          <button type="button" className="text-button sec-touch" onClick={() => { setEditing(item); setConfirmDelete(null); }} disabled={locked} aria-label={`Editar ${item.name}`}>Editar</button>
          {confirmDelete === item.id ? (
            <>
              <button type="button" className="secondary sec-touch sec-danger" onClick={() => remove(item)} disabled={locked}>Confirmar exclusão</button>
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
  const eventIdsWithItems = new Set(snapshot.items.map((i) => i.event_id).filter(Boolean));
  const listEvents = snapshot.events.filter((e) => !e.archived && (e.has_list || eventIdsWithItems.has(e.id)));
  const placeTitle = (id: string | null) => snapshot.places.find((p) => p.id === id)?.title;

  return (
    <div className="sec-page sec-shop-layout">
      <section className="sec-intro">
        <span className="sec-eyebrow">AS PEQUENAS COISAS TAMBÉM CONTAM</span>
        <h1>LEMBREI DA GENTE.</h1>
        <p className="muted">O que buscar no mercado, em casa ou para o carro. Compartilhado entre vocês dois.</p>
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

      <section className="sec-card" aria-labelledby="sec-loose-title">
        <h2 id="sec-loose-title" className="sec-label">ITENS AVULSOS</h2>
        {!boughtView && (
          <ItemForm idPrefix="new-loose" initial={emptyDraft()} submitLabel="Adicionar item" disabled={locked} showCategory onSubmit={(d) => create(d, null)} />
        )}
        {CATEGORIES.map((c) => {
          const items = visible.filter((i) => i.event_id === null && i.category === c.id).sort(byName);
          return (
            <section key={c.id} className="sec-shop-group" aria-labelledby={`sec-cat-${c.id}`}>
              <h3 id={`sec-cat-${c.id}`}>{c.label} <span className="muted">({items.length})</span></h3>
              {items.length ? <ul className="sec-list sec-shop-list">{items.map(row)}</ul> : (
                <p className="sec-small muted">{boughtView ? 'Nada comprado aqui ainda.' : 'Nada faltando aqui.'}</p>
              )}
            </section>
          );
        })}
      </section>

      <section aria-labelledby="sec-event-lists-title">
        <h2 id="sec-event-lists-title" className="sec-label">LISTAS POR EVENTO</h2>
        {listEvents.length === 0 && <p className="sec-small muted">Nenhum evento com lista. Ative a lista dentro de um evento, se precisar.</p>}
        {listEvents.map((e) => {
          const items = visible.filter((i) => i.event_id === e.id).sort(byName);
          const place = placeTitle(e.place_id);
          return (
            <section key={e.id} className="sec-card sec-shop-group" aria-labelledby={`sec-ev-${e.id}`}>
              <h3 id={`sec-ev-${e.id}`}>{e.title}</h3>
              <p className="sec-small muted">{[place ?? 'Sem lugar', e.status, PURCHASE_MODES[e.purchase_mode] ?? PURCHASE_MODES.juntos].join(' · ')}</p>
              {items.length ? <ul className="sec-list sec-shop-list">{items.map(row)}</ul> : (
                <p className="sec-small muted">{boughtView ? 'Nada comprado nesta lista ainda.' : 'Nada faltando nesta lista.'}</p>
              )}
              {!boughtView && (
                <ItemForm idPrefix={`new-${e.id}`} initial={emptyDraft('outros')} submitLabel="Adicionar à lista" disabled={locked} showCategory={false} onSubmit={(d) => create(d, e.id)} />
              )}
              <button type="button" className="text-button sec-touch" onClick={() => onOpenEvent(e.id)}>Abrir evento ↗</button>
            </section>
          );
        })}
      </section>

      <p className="sec-small muted">Comprou sem querer? O aviso permite desfazer. Itens só são adicionados por vocês; nenhum pedido é feito ou enviado.</p>
    </div>
  );
}

export default ShoppingPage;
