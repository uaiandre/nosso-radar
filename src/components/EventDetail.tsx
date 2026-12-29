import { useState, type FormEvent } from 'react';
import type { EventComment, PageProps, RadarEvent, ShoppingItem, UUID } from '../lib/types';
import { availableReminder, isMarketTrip, itemBelongsToEvent, marketSelection } from '../lib/market';
import EventEditor, { ACTIVITIES_KEY, definitionFor, eventEstimate, optionalListHidden, parseActivities, purchaseModes } from './EventEditor';
import {
  AuthorLine, ConfirmAction, DELETE_FAILED, Icon, RadarDialog, SAVE_FAILED, formatDate, formatInstantSP, placeReference,
  profileName, typeLabel, type AvatarUrl,
} from './PlaceEditor';
import './radar.css';

export type EventDetailProps = PageProps & {
  event: RadarEvent;
  onClose: () => void;
  onShowPlace?: (placeId: UUID) => void;
  avatarUrl?: AvatarUrl;
};

function CarinhoIcon({ fire }: { fire: boolean }) {
  return (
    <svg className="carinho-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {fire
        ? <><path d="M11.2 19.4 4.6 13c-3.4-3.3-1.5-8.9 3-8.9 1.7 0 3.1.9 3.9 2.2" /><path d="M15.9 10.4c-1.7 0-2.9-1.1-2.9-2.6 0-1.3.8-2.3 1.6-3.1.2.8.6 1.3 1.1 1.5.2-1.5.9-2.6 2.1-3.4-.2 1.4.4 2.2.9 2.9.4.6.7 1.2.7 2 0 1.6-1.4 2.7-3.5 2.7Z" /><path d="M18.5 13v7M15 16.5h7" /></>
        : <><path d="M11.2 19.4 4.6 13c-3.4-3.3-1.5-8.9 3-8.9 1.7 0 3.1.9 3.9 2.2.8-1.3 2.2-2.2 3.9-2.2 2.4 0 4 1.6 4.4 3.6" /><path d="M17.5 12.5v7M14 16h7" /></>}
    </svg>
  );
}

export function interestedIn(snapshot: PageProps['snapshot'], eventId: UUID) {
  return snapshot.interests.filter((i) => i.event_id === eventId).map((i) => i.user_id);
}

export function CarinhoBadge({ snapshot, eventId }: { snapshot: PageProps['snapshot']; eventId: UUID }) {
  const who = interestedIn(snapshot, eventId);
  if (!who.length) return null;
  const both = who.length >= 2 && snapshot.profiles.every((p) => who.includes(p.user_id));
  return (
    <span className="carinho-badge" data-carinho={both ? 'fire' : 'heart'}>
      <CarinhoIcon fire={both} /><span>{both ? 'Os dois topam' : `${profileName(snapshot, who[0])} topa`}</span>
    </span>
  );
}

export function expectation(snapshot: PageProps['snapshot'], e: RadarEvent) {
  return e.expected_for ? `${profileName(snapshot, e.expected_for)} vai gostar disso` : 'Os dois vão gostar disso';
}

export function TopoButton({ event, userId, snapshot, onInterest, onError, className = 'topo', busy }:
  { event: RadarEvent; userId: UUID; snapshot: PageProps['snapshot']; onInterest: PageProps['onInterest']; onError: PageProps['onError']; className?: string; busy?: boolean }) {
  const [pending, setPending] = useState(false);
  const mine = interestedIn(snapshot, event.id).includes(userId);
  if (event.status === 'Fizemos') return null;
  return (
    <button type="button" className={className} aria-pressed={mine} disabled={pending || busy}
      aria-label={`${mine ? 'Retirar' : 'Marcar'} meu Topo em ${event.title}`}
      onClick={async () => {
        setPending(true);
        try { await onInterest(event.id, !mine); } catch (err) { onError(err); } finally { setPending(false); }
      }}>
      <Icon name="heart" />{pending ? 'Salvando…' : mine ? 'Eu topo!' : 'Topo!'}
    </button>
  );
}

function listHeading(kind: string) {
  return kind === 'mercado' ? 'LISTA DESTA IDA' : kind === 'cinema' || kind === 'filme-casa' ? 'LANCHES DA SESSÃO' : 'LISTA DESTE PROGRAMA';
}
function listPlaceholder(kind: string) {
  return kind === 'mercado' ? 'Produto desta ida ao mercado' : kind === 'cinema' || kind === 'filme-casa' ? 'Pipoca, bebida ou outro lanche' : 'O que precisamos para este programa?';
}

interface Undo { id: UUID; bought: boolean; version: number; expect: boolean }

const isTripSelection = (item: ShoppingItem, eventId: UUID) => item.trip_event_id === eventId && item.event_id !== eventId;

function ItemRow({ item, props, onStatus }: { item: ShoppingItem; props: EventDetailProps; onStatus: (text: string, undo?: Undo) => void }) {
  const { snapshot, busy, onSave, onDelete, onError } = props;
  const selected = isTripSelection(item, props.event.id);
  const [editing, setEditing] = useState<ShoppingItem | null>(null);
  const [name, setName] = useState(item.name);
  const [qty, setQty] = useState(item.qty);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const latest = () => snapshot.items.find((i) => i.id === item.id) ?? item;

  async function toggle() {
    setPending(true);
    const target = !item.bought;
    try {
      await onSave('shopping_items', { bought: target }, latest());
      onStatus(`${target ? 'Marcado como comprado' : 'Recolocado na lista'}: ${item.name}.`, { id: item.id, bought: !target, version: item.version + 1, expect: target });
    } catch (err) {
      onStatus('Não foi possível alterar o item. Nada mudou.');
      onError(err);
    } finally { setPending(false); }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError('Escreva o nome do item.'); return; }
    setPending(true); setError('');
    try {
      await onSave('shopping_items', { name: name.trim().slice(0, 160), qty: qty.trim().slice(0, 40) }, editing ?? item);
      setEditing(null);
      onStatus('Item atualizado.');
    } catch (err) { setError(SAVE_FAILED); onError(err); } finally { setPending(false); }
  }

  async function release() {
    setPending(true);
    try {
      await onSave('shopping_items', { trip_event_id: null }, latest());
      onStatus(`Tirado desta ida: ${item.name}. O lembrete continua na lista do Mercado.`);
    } catch (err) {
      onStatus('Não foi possível tirar o item desta ida. Nada mudou.');
      onError(err);
    } finally { setPending(false); }
  }

  if (editing) {
    return (
      <li className="shop-row editing">
        <form className="shop-add" onSubmit={save} noValidate>
          <label>Item<input value={name} maxLength={160} required onChange={(e) => setName(e.target.value)} /></label>
          <label>Quantidade<input value={qty} maxLength={40} onChange={(e) => setQty(e.target.value)} /></label>
          <div className="inline-actions">
            <button className="primary" type="submit" disabled={pending || busy}>{pending ? 'Salvando…' : 'Salvar item'}</button>
            <button className="secondary" type="button" disabled={pending} onClick={() => { setEditing(null); setName(item.name); setQty(item.qty); setError(''); }}>Cancelar</button>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
        </form>
      </li>
    );
  }
  return (
    <li className="shop-row">
      <button type="button" className={`check-button${item.bought ? ' done' : ''}`} aria-pressed={item.bought} disabled={pending || busy}
        aria-label={`${item.bought ? 'Recolocar na lista' : 'Marcar comprado'}: ${item.name}`} onClick={toggle}>{item.bought ? '✓' : ''}</button>
      <div className="shop-text">
        <strong className={item.bought ? 'bought' : ''}>{item.name}</strong>
        <small>{[item.qty, item.note, item.bought ? 'comprado' : 'falta', `pedido por ${profileName(snapshot, item.author_id)}`, selected ? 'lembrete do Mercado' : ''].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="row-actions">
        <button type="button" className="text-button" aria-label={`Editar ${item.name}`} onClick={() => { setName(item.name); setQty(item.qty); setEditing(item); }}>Editar</button>
        {selected
          ? <button type="button" className="text-button" disabled={pending || busy} aria-label={`Tirar ${item.name} desta ida, sem excluir o lembrete`} onClick={release}>Tirar da ida</button>
          : <ConfirmAction label="Excluir" confirmLabel="Excluir item" disabled={busy} question={`Excluir “${item.name}” da lista?`}
              onConfirm={async () => {
                try { await onDelete('shopping_items', latest()); onStatus('Item excluído.'); return true; } catch (err) { onStatus(DELETE_FAILED); onError(err); return false; }
              }} />}
      </div>
    </li>
  );
}

function EventShopping({ event, props }: { event: RadarEvent; props: EventDetailProps }) {
  const { snapshot, userId, busy, onSave, onError } = props;
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ text: string; undo?: Undo } | null>(null);
  const [pickPending, setPickPending] = useState<UUID | null>(null);
  const def = definitionFor(event.kind);
  const items = snapshot.items.filter((i) => itemBelongsToEvent(i, event.id));
  if (def.noList) return null;
  const reminders = event.kind === 'mercado' && event.has_list
    ? snapshot.items.filter(availableReminder).sort((a, b) => a.created_at.localeCompare(b.created_at))
    : [];
  const canPick = isMarketTrip(event);
  const missing = items.filter((i) => !i.bought);
  const bought = items.filter((i) => i.bought);
  const onStatus = (text: string, undo?: Undo) => setStatus({ text, undo });

  if (!event.has_list) {
    return (
      <details className="event-shopping ux-options">
        <summary>{optionalListHidden(event.kind) ? 'Lista de preparação (opcional)' : 'Lista do evento (opcional)'}</summary>
        <p className="small muted">Este evento não tem lista{items.length ? ` ativa (${items.length} ${items.length === 1 ? 'item guardado' : 'itens guardados'})` : ''}. Ative só se precisar.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="button" className="secondary" disabled={pending || busy} onClick={async () => {
          setPending(true); setError('');
          try { await onSave('events', { has_list: true }, event); } catch (err) { setError(SAVE_FAILED); onError(err); } finally { setPending(false); }
        }}>{pending ? 'Salvando…' : 'Ativar lista para este evento'}</button>
        {event.kind === 'mercado' && items.length > 0 && <ul className="shop-group">{items.map((item) => <ItemRow key={item.id} item={item} props={props} onStatus={onStatus} />)}</ul>}
        {status && <p className="notice" role="status">{status.text}</p>}
      </details>
    );
  }

  async function pick(item: ShoppingItem) {
    setPickPending(item.id); setError('');
    try {
      const target = snapshot.items.find((i) => i.id === item.id) ?? item;
      await onSave('shopping_items', marketSelection(target, event), target);
      setStatus({ text: `Separado para esta ida: ${item.name}. Continua sendo o mesmo lembrete.` });
    } catch (err) { setError('Não foi possível separar este lembrete. Ele continua na lista do Mercado.'); onError(err); } finally { setPickPending(null); }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const text = name.trim();
    if (!text) { setError('Escreva o nome do item.'); return; }
    setPending(true); setError('');
    try {
      await onSave('shopping_items', {
        author_id: userId, group_id: snapshot.group.id, event_id: event.id, name: text.slice(0, 160), qty: qty.trim().slice(0, 40),
        note: '', category: event.kind === 'mercado' ? 'mercado' : 'outros', bought: false,
      });
      setName(''); setQty('');
      setStatus({ text: `Adicionado à lista: ${text}.` });
    } catch (err) { setError(SAVE_FAILED); onError(err); } finally { setPending(false); }
  }

  return (
    <section className="event-shopping" aria-labelledby="event-shopping-title">
      <h3 id="event-shopping-title">{listHeading(event.kind)}</h3>
      <p className="small muted">{purchaseModes[event.purchase_mode] ?? purchaseModes.juntos}. Só para planejar: nenhum pedido é feito ou enviado.</p>
      {['cinema', 'filme-casa', 'jogar', 'gatos'].includes(event.kind) && (
        <div className="snack-suggestions" aria-label="Sugestões, nada entra sozinho">
          {['Pipoca', 'Bebida', 'Lanche vegano'].map((s) => <button key={s} type="button" className="secondary" onClick={() => setName(s)}>{s}</button>)}
        </div>
      )}
      <p className="eyebrow list-group-label">FALTA ({missing.length})</p>
      {missing.length ? <ul className="shop-group">{missing.map((i) => <ItemRow key={i.id} item={i} props={props} onStatus={onStatus} />)}</ul>
        : <p className="small muted">{items.length ? 'Nada faltando nesta lista.' : 'Lista vazia. Nada é adicionado sozinho.'}</p>}
      {bought.length > 0 && <>
        <p className="eyebrow list-group-label">COMPRADOS ({bought.length})</p>
        <ul className="shop-group">{bought.map((i) => <ItemRow key={i.id} item={i} props={props} onStatus={onStatus} />)}</ul>
      </>}
      {event.kind === 'mercado' && (
        <details className="ux-options">
          <summary>Separar lembretes do Mercado ({reminders.length})</summary>
          {!canPick
            ? <p className="small muted">Só uma ida ativa (não arquivada nem Fizemos) pode receber lembretes.</p>
            : reminders.length
              ? <ul className="shop-group">
                  {reminders.map((r) => (
                    <li key={r.id} className="shop-row">
                      <div className="shop-text">
                        <strong>{r.name}</strong>
                        <small>{[r.qty, `pedido por ${profileName(snapshot, r.author_id)}`].filter(Boolean).join(' · ')}</small>
                      </div>
                      <div className="row-actions">
                        <button type="button" className="secondary" disabled={busy || pickPending !== null} aria-label={`Separar ${r.name} para esta ida`} onClick={() => pick(r)}>
                          {pickPending === r.id ? 'Salvando…' : 'Separar'}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              : <p className="small muted">Nenhum lembrete do Mercado livre. Lembretes já em outra ida ou comprados não aparecem.</p>}
          <p className="small muted">Separar não copia nem muda o lembrete; “Tirar da ida” devolve para a lista do Mercado.</p>
        </details>
      )}
      {status && (
        <p className="notice" role="status">
          {status.text}{' '}
          {status.undo && <button type="button" className="text-button" disabled={busy} onClick={async () => {
            const undo = status.undo!;
            const target = snapshot.items.find((i) => i.id === undo.id);
            if (!target) { setStatus({ text: 'Este item não existe mais; nada para desfazer.' }); return; }
            if (target.version !== undo.version || target.bought !== undo.expect) { setStatus({ text: 'O item mudou desde então. Nada foi desfeito para não sobrescrever a outra alteração.' }); return; }
            try { await onSave('shopping_items', { bought: undo.bought }, target); setStatus({ text: 'Desfeito.' }); } catch (err) { setStatus({ text: 'Não foi possível desfazer agora.' }); onError(err); }
          }}>Desfazer</button>}
        </p>
      )}
      <form className="shop-add event-shop-form" onSubmit={add} noValidate>
        <label>Item<input name="name" required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} placeholder={listPlaceholder(event.kind)} /></label>
        <label>Quantidade opcional<input name="qty" maxLength={40} value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Ex.: 2" /></label>
        <button className="primary" type="submit" disabled={pending || busy}>{pending ? 'Salvando…' : 'Adicionar à lista'}</button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}

function CommentEntry({ comment, props }: { comment: EventComment; props: EventDetailProps }) {
  const { snapshot, userId, busy, onSave, onDelete, onError, avatarUrl } = props;
  const [editing, setEditing] = useState<EventComment | null>(null);
  const [text, setText] = useState(comment.text);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const mine = comment.author_id === userId;
  const latest = () => snapshot.comments.find((c) => c.id === comment.id) ?? comment;

  async function save(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value) { setError('O comentário não pode ficar vazio. Para remover, use Excluir.'); return; }
    setPending(true); setError('');
    try { await onSave('event_comments', { text: value.slice(0, 1000) }, editing ?? comment); setEditing(null); }
    catch (err) { setError(SAVE_FAILED); onError(err); } finally { setPending(false); }
  }

  return (
    <li className="comment-entry">
      <AuthorLine snapshot={snapshot} userId={comment.author_id} label="Comentário de" avatarUrl={avatarUrl} />
      {editing
        ? <form className="comment-form" onSubmit={save} noValidate>
            <label>Editar comentário<textarea rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="inline-actions">
              <button className="primary" type="submit" disabled={pending || busy}>{pending ? 'Salvando…' : 'Salvar comentário'}</button>
              <button className="secondary" type="button" disabled={pending} onClick={() => { setEditing(null); setText(comment.text); setError(''); }}>Cancelar</button>
            </div>
          </form>
        : <p className="comment-text">{comment.text}</p>}
      <small className="muted">
        <time dateTime={comment.created_at}>{formatInstantSP(comment.created_at, true)}</time>
        {comment.updated_at && comment.updated_at !== comment.created_at ? ' · editado' : ''}
      </small>
      {mine && !editing && (
        <div className="row-actions">
          <button type="button" className="text-button" onClick={() => { setText(comment.text); setEditing(comment); }}>Editar</button>
          <ConfirmAction label="Excluir" confirmLabel="Excluir comentário" disabled={busy} question="Excluir este comentário? Não dá para desfazer."
            onConfirm={async () => { try { await onDelete('event_comments', latest()); return true; } catch (err) { setError(DELETE_FAILED); onError(err); return false; } }} />
        </div>
      )}
      {!editing && error && <p className="form-error" role="alert">{error}</p>}
    </li>
  );
}

function EventComments({ event, props }: { event: RadarEvent; props: EventDetailProps }) {
  const { snapshot, userId, busy, onSave, onError } = props;
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const comments = snapshot.comments.filter((c) => c.event_id === event.id).sort((a, b) => a.created_at.localeCompare(b.created_at));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value) { setError('Escreva um comentário antes de enviar.'); return; }
    setPending(true); setError('');
    try {
      await onSave('event_comments', { event_id: event.id, author_id: userId, group_id: snapshot.group.id, text: value.slice(0, 1000) });
      setText('');
    } catch (err) { setError(SAVE_FAILED); onError(err); } finally { setPending(false); }
  }

  return (
    <section className="event-comments" aria-labelledby="event-comments-title">
      <h3 id="event-comments-title">CONVERSA DO EVENTO</h3>
      {comments.length ? <ol className="discussion">{comments.map((c) => <CommentEntry key={c.id} comment={c} props={props} />)}</ol> : <p className="small muted">Nenhum comentário ainda.</p>}
      <form className="comment-form" onSubmit={submit} noValidate>
        <label>Comentário de {profileName(snapshot, userId)}
          <textarea name="comment" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" className="primary" disabled={pending || busy}>{pending ? 'Enviando…' : 'Comentar'}</button>
        <p className="small muted">Cada pessoa escreve e edita só os próprios comentários. Comentar não marca Topo nem muda o evento.</p>
      </form>
    </section>
  );
}

export function EventDetail(props: EventDetailProps) {
  const { snapshot, userId, busy, onSave, onDelete, onError, onClose, onShowPlace, avatarUrl } = props;
  const event = snapshot.events.find((e) => e.id === props.event.id) ?? props.event;
  const [editBase, setEditBase] = useState<RadarEvent | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const place = event.place_id ? snapshot.places.find((p) => p.id === event.place_id) ?? null : null;
  const def = definitionFor(event.kind);
  const estimate = eventEstimate(event, snapshot);
  const reference = place && !def.noCost ? placeReference(place) : '';
  const interested = interestedIn(snapshot, event.id);
  const done = event.status === 'Fizemos';
  const nicheFields = def.fields.filter(([key]) => event.niche?.[key]);
  const activities = parseActivities(event.niche?.[ACTIVITIES_KEY]);
  const tripSelections = snapshot.items.filter((i) => isTripSelection(i, event.id)).length;

  async function change(values: Record<string, unknown>, success: string) {
    setPending(true); setMessage('');
    try { await onSave('events', values, event); setMessage(success); }
    catch (err) { setMessage('Não foi possível salvar agora. Nada mudou; tente de novo.'); onError(err); }
    finally { setPending(false); }
  }

  if (editBase && editBase.id === event.id) {
    return (
      <RadarDialog labelledBy="event-editor-title" onClose={() => setEditBase(null)}>
        <EventEditor snapshot={snapshot} userId={userId} busy={busy} event={editBase} onSave={onSave} onError={onError}
          onDone={(text) => { setEditBase(null); setMessage(text); }} onCancel={() => setEditBase(null)} />
      </RadarDialog>
    );
  }

  return (
    <RadarDialog labelledBy="detail-title" onClose={onClose} className="event-detail">
      <div className="dialog-head">
        <span className="eyebrow">{event.category.toUpperCase()} · {event.status.toUpperCase()}{event.archived ? ' · ARQUIVADO' : ''}</span>
        <button type="button" className="icon-button" aria-label="Fechar evento" onClick={onClose}>×</button>
      </div>
      <div className={`card-art detail-art ${event.art}`}><Icon name={event.art} /></div>
      <p className="expectation"><Icon name="spark" />{expectation(snapshot, event)}</p>
      <p className="carinho-line">
        <CarinhoBadge snapshot={snapshot} eventId={event.id} />
        <small className="carinho-note">{interested.length ? 'Sinal que vem só do Topo de cada pessoa. Não combina data nem muda o estado.' : 'Quando alguém der Topo, aparece um sinal de carinho aqui.'}</small>
      </p>
      <h2 id="detail-title">{event.title}</h2>
      <AuthorLine snapshot={snapshot} userId={event.author_id} label="Ideia de" avatarUrl={avatarUrl} />
      {event.description && <p className="place-description">{event.description}</p>}
      {event.destination && <p className="place-address">Destino: {event.destination}</p>}
      <div className="detail-meta">
        <p>{formatDate(event.date)}{event.time ? ` · ${event.time.slice(0, 5)}` : ''}{event.date ? ' (horário de São Paulo)' : ''}</p>
        <p>{place ? `Lugar: ${place.title} · ${typeLabel(place.type)}` : 'Sem lugar vinculado. Um evento em casa ou uma viagem também vale.'}</p>
        {estimate && <p className="event-budget">{estimate}. Valor informado manualmente, sem cobrança.</p>}
        {reference && <p className="small muted">{reference} do lugar, não verificada.</p>}
        {done && <p className="small muted">Fizemos em {formatInstantSP(event.completed_at) || 'data não registrada'}{event.completed_by ? ` · marcado por ${profileName(snapshot, event.completed_by)}` : ''}</p>}
      </div>
      {place && onShowPlace && <button type="button" className="text-button place-link" onClick={() => onShowPlace(place.id)}><Icon name="pin" />Ver {place.title} no radar</button>}
      <div className="interest-row">
        {snapshot.profiles.map((p) => (
          <span key={p.user_id} className={`interest${interested.includes(p.user_id) ? ' yes' : ''}`}>
            {profileName(snapshot, p.user_id)} {interested.includes(p.user_id) ? '· Topo!' : '· ainda não marcou'}
          </span>
        ))}
      </div>
      {message && <p className="notice" role="status">{message}</p>}
      <div className="detail-controls">
        <TopoButton event={event} userId={userId} snapshot={snapshot} onInterest={props.onInterest} onError={onError} busy={busy} />
        {done
          ? <button type="button" className="secondary" disabled={pending || busy}
              onClick={() => change({ status: event.previous_status ?? 'Ideia', archived: false }, `Evento reaberto como ${event.previous_status ?? 'Ideia'}.`)}>
              {pending ? 'Salvando…' : `Reabrir (volta para ${event.previous_status ?? 'Ideia'})`}
            </button>
          : <>
              <button type="button" className="secondary" disabled={pending || busy}
                onClick={() => change({ status: event.status === 'Combinado' ? 'Ideia' : 'Combinado' }, event.status === 'Combinado' ? 'Voltou para Ideia.' : 'Marcado como Combinado.')}>
                {event.status === 'Combinado' ? 'Voltar para Ideia' : 'Marcar Combinado'}
              </button>
              <button type="button" className="secondary" disabled={pending || busy}
                onClick={() => change({ status: 'Fizemos' }, 'Marcado como Fizemos. Dá para reabrir quando quiserem.')}>Marcar Fizemos</button>
            </>}
      </div>
      <p className="small muted">O estado só muda quando alguém toca aqui. Data, Topo e comentários não mudam nada sozinhos.</p>
      {(activities.length > 0 || nicheFields.length > 0) && (
        <section className="event-niche">
          <h3>{def.heading}</h3>
          {activities.length > 0 && <p><strong>Atividades:</strong> {activities.join(' · ')}</p>}
          {nicheFields.map((f) => <p key={f[0]}><strong>{f[1]}:</strong> {event.niche[f[0]]}</p>)}
        </section>
      )}
      <EventShopping event={event} props={{ ...props, event }} />
      <EventComments event={event} props={{ ...props, event }} />
      <section className="danger-zone" aria-label="Gerenciar evento">
        <div className="inline-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => { setMessage(''); setEditBase(event); }}>Editar evento</button>
          <button type="button" className="secondary" disabled={pending || busy}
            onClick={() => change({ archived: !event.archived }, event.archived ? 'Evento desarquivado.' : 'Evento arquivado. Ele sai das listas do Radar, mas continua guardado.')}>
            {event.archived ? 'Desarquivar' : 'Arquivar'}
          </button>
        </div>
        <ConfirmAction label="Excluir evento" confirmLabel="Excluir definitivamente" disabled={busy || pending}
          question={`Excluir “${event.title}”? A conversa e a lista deste evento deixam de existir com ele.${tripSelections ? ` ${tripSelections === 1 ? 'O lembrete separado do Mercado volta' : `Os ${tripSelections} lembretes separados do Mercado voltam`} para a lista do Mercado.` : ''} Não dá para desfazer. Se quiser só tirar do radar, use Arquivar.`}
          onConfirm={async () => {
            try { await onDelete('events', event); onClose(); return true; }
            catch (err) { setMessage(DELETE_FAILED); onError(err); return false; }
          }} />
      </section>
    </RadarDialog>
  );
}

export default EventDetail;
