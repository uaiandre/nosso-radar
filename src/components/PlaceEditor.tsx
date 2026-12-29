import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { categoryLabel, categorySuggestions, normalKey, normalizeCategories } from '../lib/categories';
import { todaySP } from '../lib/domain';
import type { EntityName, Place, Snapshot, UUID, Versioned } from '../lib/types';

export const placeTypes: [string, string][] = [
  ['casa', 'Casa'], ['restaurante', 'Restaurante'], ['cafe', 'Café'], ['bar', 'Bar'],
  ['mercado', 'Mercado'], ['loja', 'Loja'], ['parque', 'Parque ou passeio ao ar livre'], ['cinema', 'Cinema'],
  ['teatro', 'Teatro ou show'], ['academia', 'Academia'], ['museu', 'Museu ou exposição'], ['saude', 'Saúde'],
  ['servico', 'Serviço ou compromisso'], ['multiuso', 'Multiuso (shopping, SESC…)'], ['hospedagem', 'Hospedagem'], ['outro', 'Outro lugar'],
];
export const priceTypes = ['restaurante', 'cafe', 'bar'];
export const foodTypes = ['restaurante', 'cafe', 'bar', 'mercado'];
export const cuisines: [string, string][] = [
  ['', 'Não definido'], ['brasileira', 'Brasileira'], ['arabe', 'Árabe'], ['italiana', 'Italiana'], ['japonesa', 'Japonesa'],
  ['mexicana', 'Mexicana'], ['indiana', 'Indiana'], ['chinesa', 'Chinesa'], ['coreana', 'Coreana'], ['variada', 'Variada'], ['outra', 'Outra'],
];
export const veganOptions: [Place['vegan'], string][] = [['unknown', 'Não verificado'], ['yes', 'Tem opção vegana'], ['no', 'Sem opção vegana']];

export const typeLabel = (type: string) => (placeTypes.find(([v]) => v === type) ?? placeTypes[placeTypes.length - 1])[1];
export const cuisineLabel = (value: string) => cuisines.find(([v]) => v === value && v)?.[1] ?? (value ? 'Outra culinária' : '');
export const hasPoint = (p: Pick<Place, 'lat' | 'lng'>) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.lat !== null && p.lng !== null;

export function veganLabel(p: Place) {
  if (!foodTypes.includes(p.type)) return '';
  return p.vegan === 'yes' ? 'Opção vegana · informado por vocês' : p.vegan === 'no' ? 'Sem opção vegana · informado por vocês' : 'Opção vegana não verificada';
}

export function money(value: number) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function parseCost(value: string): number | null {
  const text = value.trim().replace(',', '.');
  if (text === '') return null;
  const cost = Number(text);
  return Number.isFinite(cost) && cost >= 0 && cost <= 10_000_000 ? cost : Number.NaN;
}

export function placeReference(p: Place) {
  if (!priceTypes.includes(p.type) || p.cost === null) return '';
  return `Referência manual: ${money(p.cost)} ${p.cost_kind === 'total' ? 'no total' : 'por pessoa'}`;
}

const SP = 'America/Sao_Paulo';
export { todaySP };
export function formatDate(date: string | null) {
  if (!date) return 'Sem data, sem pressa';
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
}
export function formatInstantSP(iso: string | null, withTime = false) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', { timeZone: SP, day: '2-digit', month: '2-digit', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) }).format(d);
}

export function profileName(snapshot: Snapshot, id: UUID | null | undefined) {
  if (!id) return 'Alguém';
  return snapshot.profiles.find((p) => p.user_id === id)?.display_name?.trim() || 'Alguém';
}
export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export type AvatarUrl = (userId: UUID) => string | null;

export function Avatar({ snapshot, userId, avatarUrl, large = false }: { snapshot: Snapshot; userId: UUID; avatarUrl?: AvatarUrl; large?: boolean }) {
  const index = snapshot.profiles.findIndex((p) => p.user_id === userId);
  const url = avatarUrl?.(userId) ?? null;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return (
    <span className={`portrait${index === 1 ? ' peach' : ''}${large ? ' large' : ''}`}>
      {url && !failed
        ? <img src={url} alt="" width={64} height={64} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        : <span aria-hidden="true">{initials(profileName(snapshot, userId))}</span>}
    </span>
  );
}

export function AuthorLine({ snapshot, userId, label, avatarUrl }: { snapshot: Snapshot; userId: UUID; label: string; avatarUrl?: AvatarUrl }) {
  return (
    <div className="author-line">
      <Avatar snapshot={snapshot} userId={userId} avatarUrl={avatarUrl} />
      <span><small>{label}</small><strong>{profileName(snapshot, userId)}</strong></span>
    </div>
  );
}

const iconPaths: Record<string, string> = {
  planos: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h8M8 12h8M8 16h4"/>',
  calendario: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v5M17 3v5M3 11h18"/>',
  compras: '<path d="M5 7h14l2 14H3L5 7ZM8 8V6a4 4 0 0 1 8 0v2"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
  heart: '<path d="M12 20 4 12C-1 5 7 1 12 7c5-6 13-2 8 5Z"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  check: '<path d="m5 12 4 4L20 5"/>',
  food: '<path d="M6 3v7c0 3 6 3 6 0V3M9 3v29M19 3v14h5M24 3v29"/>',
  game: '<path d="M7 10h18c5 0 10 17 6 20-3 2-7-6-9-6H10c-2 0-6 8-9 6-4-3 1-20 6-20Z"/><path d="M7 15v8M3 19h8M24 15v1M28 20v1"/>',
  park: '<path d="M16 30V16M16 2 5 15h5L2 24h28l-8-9h5L16 2ZM5 32h24"/>',
  train: '<path d="M3 8v8M7 5v14M17 5v14M21 8v8M7 12h10"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  car: '<path d="m5 7 2-4h10l2 4M3 11l2-4h14l2 4v7H3v-7ZM7 18v3M17 18v3M6 13h2M16 13h2"/>',
  company: '<path d="M3 20v-2a5 5 0 0 1 10 0v2M14 14a5 5 0 0 1 7 4v2"/><circle cx="8" cy="6" r="3"/><path d="M16 3a3 3 0 0 1 0 6"/>',
  cat: '<path d="m4 10-1-7 6 4a10 10 0 0 1 6 0l6-4-1 7c4 8-1 12-8 12S0 18 4 10Z"/><path d="M8 12v1M16 12v1m-5 4 1 1 1-1M3 16H1m22 0h-2"/>',
  spark: '<path d="m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3Z"/>',
};

/* Paths are fixed constants above, never user data. */
export function Icon({ name }: { name: string }) {
  const wide = ['food', 'game', 'park'].includes(name);
  return (
    <svg viewBox={wide ? '0 0 34 34' : '0 0 24 24'} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: iconPaths[name] ?? iconPaths.spark }} />
  );
}

export function RadarDialog({ labelledBy, onClose, children, className = '' }: { labelledBy: string; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
    const cancel = (e: Event) => { e.preventDefault(); closeRef.current(); };
    d.addEventListener('cancel', cancel);
    return () => { d.removeEventListener('cancel', cancel); if (d.open) d.close(); };
  }, []);
  return <dialog ref={ref} className={`radar-dialog ${className}`} aria-labelledby={labelledBy}>{children}</dialog>;
}

export function ConfirmAction({ label, confirmLabel, question, onConfirm, disabled, className = 'text-button danger' }:
  { label: string; confirmLabel: string; question: ReactNode; onConfirm: () => Promise<boolean>; disabled?: boolean; className?: string }) {
  const [asking, setAsking] = useState(false);
  const [working, setWorking] = useState(false);
  if (!asking) return <button type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div className="confirm-inline" role="group" aria-label={label}>
      <p>{question}</p>
      <div className="confirm-actions">
        <button type="button" className="primary danger-fill" disabled={working || disabled} onClick={async () => {
          setWorking(true);
          const done = await onConfirm();
          setWorking(false);
          if (!done) return;
          setAsking(false);
        }}>{working ? 'Excluindo…' : confirmLabel}</button>
        <button type="button" className="secondary" disabled={working} onClick={() => setAsking(false)}>Cancelar</button>
      </div>
    </div>
  );
}

export const SAVE_FAILED = 'Não foi possível salvar agora. Seu rascunho continua aqui; tente de novo.';
export const DELETE_FAILED = 'Não foi possível excluir agora. Nada foi removido por esta tela; tente de novo.';

const splitCategories = (text: string) => normalizeCategories(text.split(','));

export interface PlaceDraft {
  title: string; type: string; description: string; categories: string; cuisine: string; vegan: Place['vegan'];
  address: string; lat: string; lng: string; cost: string; cost_kind: Place['cost_kind'];
}

export function placeDraftFrom(place: Place | null, point?: { lat: number; lng: number } | null): PlaceDraft {
  return {
    title: place?.title ?? '', type: place?.type ?? 'outro', description: place?.description ?? '',
    categories: place?.categories.join(', ') ?? '', cuisine: place?.cuisine ?? '', vegan: place?.vegan ?? 'unknown',
    address: place?.address ?? '',
    lat: point ? String(point.lat) : place?.lat != null ? String(place.lat) : '',
    lng: point ? String(point.lng) : place?.lng != null ? String(place.lng) : '',
    cost: place?.cost !== null && place?.cost !== undefined ? String(place.cost) : '',
    cost_kind: place?.cost_kind ?? 'person',
  };
}

export interface PlaceEditorProps {
  snapshot: Snapshot;
  userId: UUID;
  busy: boolean;
  place: Place | null;
  initialDraft: PlaceDraft;
  notice?: string;
  onSave: (table: EntityName, values: Record<string, unknown>, original?: Versioned) => Promise<void>;
  onDelete: (table: EntityName, original: Versioned) => Promise<void>;
  onError: (error: unknown) => void;
  onDone: (message: string) => void;
  onCancel: () => void;
  onRequestPoint: (draft: PlaceDraft) => void;
}

export function PlaceEditor({ snapshot, userId, busy, place, initialDraft, notice, onSave, onDelete, onError, onDone, onCancel, onRequestPoint }: PlaceEditorProps) {
  const [draft, setDraft] = useState<PlaceDraft>(initialDraft);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof PlaceDraft>(key: K, value: PlaceDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const [current] = useState<Place | null>(place);
  const [categoryInput, setCategoryInput] = useState('');
  const [costInitiallyOpen] = useState(() => initialDraft.cost.trim() !== '');
  const chosen = splitCategories(draft.categories);
  const suggestions = categorySuggestions(snapshot.places.flatMap((p) => p.categories));
  const chosenKeys = new Set(chosen.map(normalKey));
  const quickSuggestions = suggestions.filter((c) => !chosenKeys.has(normalKey(c))).slice(0, 6);
  const latest = current ? snapshot.places.find((p) => p.id === current.id) : undefined;
  const changedRemotely = !!current && !!latest && latest.version !== current.version;
  const removedRemotely = !!current && !latest;
  const food = foodTypes.includes(draft.type);
  const priced = priceTypes.includes(draft.type);
  const linked = current ? snapshot.events.filter((e) => e.place_id === current.id) : [];
  const titleId = 'place-editor-title';

  const resolveCategory = (text: string) => {
    const label = categoryLabel(text);
    return suggestions.find((c) => normalKey(c) === normalKey(label)) ?? label;
  };
  function addCategories(text: string) {
    const added = text.split(',').map(resolveCategory).filter(Boolean);
    if (added.length) set('categories', normalizeCategories([...chosen, ...added]).join(', '));
    setCategoryInput('');
  }
  function removeCategory(label: string) {
    set('categories', chosen.filter((c) => normalKey(c) !== normalKey(label)).join(', '));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const title = draft.title.trim();
    if (!title) { setError('Escreva o nome do lugar.'); return; }
    const latText = draft.lat.trim(), lngText = draft.lng.trim();
    const lat = latText === '' ? null : Number(latText.replace(',', '.'));
    const lng = lngText === '' ? null : Number(lngText.replace(',', '.'));
    if ((lat === null) !== (lng === null) || (lat !== null && lng !== null && (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180))) {
      setError('Informe latitude e longitude válidas juntas, ou deixe as duas vazias.'); return;
    }
    const type = placeTypes.some(([v]) => v === draft.type) || (current && draft.type === current.type) ? draft.type : 'outro';
    // Hidden type-specific fields should not erase data from an existing place.
    const cost = priceTypes.includes(type) ? parseCost(draft.cost) : current?.cost ?? null;
    if (Number.isNaN(cost)) { setError('Informe um preço de referência válido ou deixe em branco.'); return; }
    const values: Record<string, unknown> = {
      title: title.slice(0, 160), type, description: draft.description.trim().slice(0, 1500),
      categories: current && draft.categories === current.categories.join(', ') && !categoryInput.trim() ? current.categories : normalizeCategories([...draft.categories.split(','), ...categoryInput.split(',').map(resolveCategory)].map((s) => s.trim().slice(0, 60))).slice(0, 20),
      cuisine: current && draft.cuisine === current.cuisine ? current.cuisine : foodTypes.includes(type) && type !== 'mercado' && cuisines.some(([v]) => v === draft.cuisine) ? draft.cuisine : '',
      vegan: current && draft.vegan === current.vegan ? current.vegan : foodTypes.includes(type) ? draft.vegan : 'unknown',
      address: draft.address.trim().slice(0, 300), lat, lng, cost,
      cost_kind: current && (draft.cost_kind === current.cost_kind && (draft.cost === String(current.cost ?? '') || !priceTypes.includes(type))) ? current.cost_kind : cost !== null && draft.cost_kind === 'total' ? 'total' : 'person',
    };
    if (!current) { values.author_id = userId; values.group_id = snapshot.group.id; }
    setError('');
    setSaving(true);
    try {
      await onSave('places', values, current ?? undefined);
      onDone(current ? 'Lugar atualizado.' : 'Lugar adicionado ao radar.');
    } catch (err) {
      setError(SAVE_FAILED);
      onError(err);
    } finally {
      setSaving(false);
    }
  }

  async function removePlace() {
    if (!current) return false;
    setError('');
    try {
      await onDelete('places', current);
      onDone(linked.length ? `Lugar excluído. ${linked.length === 1 ? 'O evento foi para' : 'Os eventos foram para'} Ideias sem lugar.` : 'Lugar excluído.');
      return true;
    } catch (err) {
      setError(DELETE_FAILED);
      onError(err);
      return false;
    }
  }

  return (
    <>
      <div className="dialog-head">
        <span className="eyebrow">UM LUGAR PARA NÓS</span>
        <button type="button" className="icon-button" aria-label="Fechar edição de lugar" onClick={onCancel}>×</button>
      </div>
      <h2 id={titleId}>{current ? 'ESSE LUGAR É A NOSSA CARA.' : 'O QUE TEM NESTE PONTO?'}</h2>
      {notice && <p className="notice" role="status">{notice}</p>}
      <form className="radar-form" onSubmit={submit} noValidate>
        <label>Nome do lugar
          <input name="title" maxLength={160} required value={draft.title} onChange={(e) => set('title', e.target.value)} placeholder="Qual lugar entrou no radar?" />
        </label>
        <label>Tipo de lugar
          <select name="type" value={draft.type} onChange={(e) => set('type', e.target.value)}>
            {current && !placeTypes.some(([v]) => v === draft.type) && <option value={draft.type}>{draft.type} (tipo existente)</option>}
            {placeTypes.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <fieldset className="category-fields">
          <legend>O que dá para fazer lá?</legend>
          {chosen.length > 0 && (
            <ul className="category-chips" aria-label="Categorias escolhidas">
              {chosen.map((c) => (
                <li key={normalKey(c)}>
                  <span>{c}</span>
                  <button type="button" className="chip-remove" aria-label={`Remover categoria ${c}`} onClick={() => removeCategory(c)}>×</button>
                </li>
              ))}
            </ul>
          )}
          <div className="category-add">
            <label>Nova categoria
              <input name="category-new" list="place-category-suggestions" maxLength={240} value={categoryInput} placeholder="Café, passeio…"
                onChange={(e) => setCategoryInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addCategories(categoryInput); } }} />
            </label>
            <button type="button" className="secondary" disabled={!categoryInput.trim()} onClick={() => addCategories(categoryInput)}>Adicionar</button>
          </div>
          <datalist id="place-category-suggestions">
            {suggestions.filter((c) => !chosenKeys.has(normalKey(c))).map((c) => <option key={normalKey(c)} value={c} />)}
          </datalist>
          {quickSuggestions.length > 0 && (
            <div className="category-quick" aria-label="Sugestões">
              {quickSuggestions.map((c) => <button key={normalKey(c)} type="button" className="chip-add" onClick={() => addCategories(c)}>+ {c}</button>)}
            </div>
          )}
        </fieldset>
        {food && (
          <fieldset className="cost-fields">
            <legend>Para comer por lá</legend>
            {draft.type !== 'mercado' && (
              <label>Culinária
                <select name="cuisine" value={draft.cuisine} onChange={(e) => set('cuisine', e.target.value)}>
                  {current && draft.cuisine && !cuisines.some(([v]) => v === draft.cuisine) && <option value={draft.cuisine}>{draft.cuisine} (valor existente)</option>}
                  {cuisines.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
            )}
            <label>Opção vegana
              <select name="vegan" value={draft.vegan} onChange={(e) => set('vegan', e.target.value as Place['vegan'])}>
                {veganOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <p className="small muted">Informado por vocês. Confirmem cardápio e preparo com o lugar.</p>
          </fieldset>
        )}
        <label>Descrição
          <textarea name="description" maxLength={1500} rows={3} value={draft.description} onChange={(e) => set('description', e.target.value)} placeholder="O que chamou a atenção?" />
        </label>
        {priced && (
          <details className="radar-optional cost-optional" open={costInitiallyOpen}>
            <summary>Preço de referência (opcional)</summary>
            <div className="form-pair">
              <label>Referência (R$)
                <input name="cost" type="number" min={0} max={10000000} step="0.01" inputMode="decimal" value={draft.cost} onChange={(e) => set('cost', e.target.value)} />
              </label>
              <label>O valor é
                <select name="cost_kind" value={draft.cost_kind} onChange={(e) => set('cost_kind', e.target.value === 'total' ? 'total' : 'person')}>
                  <option value="person">Por pessoa</option>
                  <option value="total">Total</option>
                </select>
              </label>
            </div>
            <p className="small muted">Digitado por vocês, não verificado. Não é orçamento do evento.</p>
          </details>
        )}
        <label>Endereço opcional
          <input name="address" maxLength={300} value={draft.address} onChange={(e) => set('address', e.target.value)} placeholder="Digite manualmente" />
        </label>
        <fieldset className="coordinate-fields">
          <legend>Ponto no mapa (opcional)</legend>
          <div className="form-pair">
            <label>Latitude
              <input name="lat" type="number" min={-90} max={90} step="any" inputMode="decimal" value={draft.lat} onChange={(e) => set('lat', e.target.value)} />
            </label>
            <label>Longitude
              <input name="lng" type="number" min={-180} max={180} step="any" inputMode="decimal" value={draft.lng} onChange={(e) => set('lng', e.target.value)} />
            </label>
          </div>
          <div className="inline-actions">
            <button type="button" className="secondary" disabled={saving} onClick={() => onRequestPoint(draft)}>{draft.lat ? 'Escolher outro ponto no mapa' : 'Escolher ponto no mapa'}</button>
            {(draft.lat || draft.lng) && <button type="button" className="text-button" onClick={() => setDraft((d) => ({ ...d, lat: '', lng: '' }))}>Remover ponto do mapa</button>}
          </div>
        </fieldset>
        <details className="radar-help">
          <summary>Privacidade e dados</summary>
          <p className="small muted">Nada é buscado automaticamente: sem GPS e sem converter endereço em ponto. Categorias, preço e opção vegana são o que vocês digitam.</p>
          <p className="small muted">Só fica salvo depois da confirmação do servidor. Se der erro, o rascunho continua aqui.</p>
        </details>
        {changedRemotely && <p className="notice" role="status">Este lugar foi alterado em outra sessão depois que você abriu a edição. Ao salvar, o servidor pode recusar por conflito; seu rascunho continua aqui.</p>}
        {removedRemotely && <p className="form-error" role="alert">Este lugar foi excluído em outra sessão. Não dá para salvar esta edição.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary wide" type="submit" disabled={saving || busy || removedRemotely}>
          {saving ? 'Salvando…' : current ? 'Atualizar lugar' : 'Adicionar lugar'}
        </button>
      </form>
      {current && (
        <section className="danger-zone" aria-label="Excluir lugar">
          <ConfirmAction
            label="Excluir lugar"
            confirmLabel="Excluir definitivamente"
            disabled={saving || busy}
            question={linked.length
              ? `Excluir “${current.title}”? ${linked.length === 1 ? 'O evento ligado a ele continua' : `Os ${linked.length} eventos ligados a ele continuam`}, sem lugar, em Ideias sem lugar.`
              : `Excluir “${current.title}”? Não dá para desfazer.`}
            onConfirm={removePlace}
          />
        </section>
      )}
    </>
  );
}

export default PlaceEditor;
