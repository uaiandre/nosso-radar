import { useState, type FormEvent } from 'react';
import type { CostKind, EntityName, RadarEvent, Snapshot, UUID, Versioned } from '../lib/types';
import { Icon, SAVE_FAILED, money, parseCost, profileName, typeLabel } from './PlaceEditor';

export interface Preset { id: string; label: string; title: string; category: string; art: string }
export const presets: Preset[] = [
  { id: 'treinar', label: 'Treinar', title: 'Vamos treinar juntos?', category: 'Passear', art: 'train' },
  { id: 'restaurante', label: 'Restaurante', title: 'Comer em algum lugar', category: 'Comer', art: 'food' },
  { id: 'mercado', label: 'Mercado', title: 'Ir ao mercado juntos', category: 'Passear', art: 'compras' },
  { id: 'jogar', label: 'Jogar', title: 'Jogar alguma coisa', category: 'Em casa', art: 'game' },
  { id: 'filme-casa', label: 'Filme em casa', title: 'Escolher um filme e ficar em casa', category: 'Em casa', art: 'film' },
  { id: 'cinema', label: 'Cinema', title: 'Ver um filme no cinema', category: 'Passear', art: 'film' },
  { id: 'buscar', label: 'Me buscar', title: 'Me buscar em…', category: 'Outro', art: 'car' },
  { id: 'companhia', label: 'Ir comigo', title: 'Ir comigo a…', category: 'Outro', art: 'company' },
  { id: 'gatos', label: 'Com os gatos', title: 'Uma noite em casa com os gatos', category: 'Em casa', art: 'cat' },
  { id: 'passeio', label: 'Passeio', title: 'Um passeio sem pressa', category: 'Passear', art: 'park' },
  { id: 'espetaculo', label: 'Show ou teatro', title: 'Uma noite de espetáculo', category: 'Passear', art: 'film' },
  { id: 'cultura', label: 'Museu ou exposição', title: 'Descobrir uma exposição juntos', category: 'Passear', art: 'spark' },
  { id: 'viagem', label: 'Viagem', title: '', category: 'Viagem', art: 'car' },
  { id: 'outro', label: 'Outra ideia', title: '', category: 'Outro', art: 'spark' },
];

type Field = [key: string, label: string, kind: 'text' | 'select', choices?: string[]];
interface NicheDefinition { heading: string; fields: Field[]; list?: boolean; noCost?: boolean; noList?: boolean }
const PEOPLE = '__people__';
export const nicheDefinitions: Record<string, NicheDefinition> = {
  mercado: { heading: 'O que comprar nesta ida', fields: [], list: true },
  restaurante: { heading: 'Uma mesa para nós', fields: [['dish', 'O que querem experimentar?', 'text'], ['reservation', 'Reserva', 'select', ['A decidir', 'Não precisa', 'Precisamos reservar', 'Reserva feita por nós']]] },
  cinema: { heading: 'Nossa sessão', fields: [['film', 'Filme', 'text'], ['tickets', 'Ingressos', 'select', ['A decidir', 'Precisamos comprar', 'Já compramos']], ['snacks', 'O que comer?', 'select', ['A decidir', 'Sem lanche', 'Pipoca', 'Pipoca e bebida', 'Outro lanche']]] },
  buscar: { heading: 'Ponto de encontro', fields: [['meeting', 'Onde nos encontramos?', 'text'], ['who', 'Quem vai buscar?', 'select', [PEOPLE]]], noCost: true, noList: true },
  companhia: { heading: 'Vou com você', fields: [['meeting', 'Ponto de encontro', 'text'], ['reason', 'Qual é o compromisso?', 'text']], noCost: true, noList: true },
  jogar: { heading: 'Nosso próximo jogo', fields: [['game', 'Qual jogo?', 'text'], ['platform', 'Onde jogar?', 'select', ['A decidir', 'PC', 'Switch', 'Outro console', 'Jogo de tabuleiro']]] },
  'filme-casa': { heading: 'Sessão no sofá', fields: [['film', 'Filme ou série', 'text'], ['snacks', 'O que comer?', 'select', ['A decidir', 'Sem lanche', 'Pipoca', 'Pipoca e bebida', 'Outro lanche']]] },
  gatos: { heading: 'A turma de casa', fields: [['activity', 'O que vamos fazer com eles?', 'text']] },
  treinar: { heading: 'Treino em dupla', fields: [['activity', 'Qual treino?', 'text'], ['bring', 'O que levar?', 'text']] },
  passeio: { heading: 'Um tempo lá fora', fields: [['activity', 'Qual passeio?', 'text'], ['bring', 'O que levar?', 'text']] },
  espetaculo: { heading: 'Palco, música e companhia', fields: [['show', 'Show ou espetáculo', 'text'], ['tickets', 'Ingressos', 'select', ['A decidir', 'Precisamos comprar', 'Já compramos']]] },
  cultura: { heading: 'Uma descoberta juntos', fields: [['exhibition', 'Exposição ou visita', 'text'], ['bring', 'O que lembrar?', 'text']] },
  viagem: { heading: 'Antes de sair', fields: [['preparation', 'Preparativos', 'text']] },
  outro: { heading: 'Do jeito de vocês', fields: [['activity', 'Um detalhe do programa', 'text']] },
};
export const definitionFor = (kind: string) => nicheDefinitions[kind] ?? nicheDefinitions.outro;
export const presetFor = (kind: string) => presets.find((p) => p.id === kind) ?? presets[presets.length - 1];

export function fieldChoices(field: Field, snapshot: Snapshot) {
  const choices = field[3] ?? [];
  return choices[0] === PEOPLE ? ['A decidir', ...snapshot.profiles.map((p) => p.display_name.trim()).filter(Boolean)] : choices;
}

export const purchaseModes: Record<RadarEvent['purchase_mode'], string> = {
  juntos: 'Vamos juntos', buscar: 'Um de nós busca', pedir: 'Pedir entrega (só planejado, nada é enviado)',
};

export function eventEstimate(e: RadarEvent, snapshot: Snapshot) {
  if (definitionFor(e.kind).noCost) return '';
  if (e.cost_kind === 'individual') {
    const costs = e.person_costs ?? {};
    if (!Object.values(costs).some((v) => v !== null && v !== undefined)) return '';
    return 'Orçamento estimado: ' + snapshot.profiles.map((p) => `${profileName(snapshot, p.user_id)}: ${costs[p.user_id] == null ? 'a definir' : money(costs[p.user_id] as number)}`).join(' · ');
  }
  if (e.cost === null) return '';
  return `Orçamento estimado: ${money(e.cost)} ${e.cost_kind === 'total' ? 'no total' : 'por pessoa'}`;
}

const placeSuggestion: Record<string, string> = {
  mercado: 'mercado', restaurante: 'restaurante', cafe: 'restaurante', bar: 'restaurante', cinema: 'cinema',
  teatro: 'espetaculo', academia: 'treinar', parque: 'passeio', museu: 'cultura',
};

interface Draft {
  kind: string; title: string; expected_for: string; place_id: string; date: string; time: string;
  description: string; destination: string; cost: string; cost_kind: CostKind; person_costs: Record<UUID, string>;
  niche: Record<string, string>; has_list: boolean; purchase_mode: RadarEvent['purchase_mode'];
}

function draftFrom(event: RadarEvent | null, placeId: UUID | null, snapshot: Snapshot): Draft {
  const kind = event ? presetFor(event.kind).id : 'outro';
  return {
    kind, title: event?.title ?? '', expected_for: event?.expected_for ?? '', place_id: event ? event.place_id ?? '' : placeId ?? '',
    date: event?.date ?? '', time: event?.time?.slice(0, 5) ?? '', description: event?.description ?? '', destination: event?.destination ?? '',
    cost: event && event.cost !== null ? String(event.cost) : '', cost_kind: event?.cost_kind ?? 'person',
    person_costs: Object.fromEntries(snapshot.profiles.map((p) => [p.user_id, event?.person_costs?.[p.user_id] != null ? String(event.person_costs[p.user_id]) : ''])),
    niche: { ...(event?.niche ?? {}) }, has_list: event ? event.has_list : !!definitionFor(kind).list, purchase_mode: event?.purchase_mode ?? 'juntos',
  };
}

export interface EventEditorProps {
  snapshot: Snapshot;
  userId: UUID;
  busy: boolean;
  event: RadarEvent | null;
  initialPlaceId?: UUID | null;
  onSave: (table: EntityName, values: Record<string, unknown>, original?: Versioned) => Promise<void>;
  onError: (error: unknown) => void;
  onDone: (message: string) => void;
  onCancel: () => void;
}

export function EventEditor({ snapshot, userId, busy, event, initialPlaceId = null, onSave, onError, onDone, onCancel }: EventEditorProps) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(event, initialPlaceId, snapshot));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [current] = useState<RadarEvent | null>(event);
  const latest = current ? snapshot.events.find((e) => e.id === current.id) : undefined;
  const changedRemotely = !!current && !!latest && latest.version !== current.version;
  const removedRemotely = !!current && !latest;
  const def = definitionFor(draft.kind);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const listItems = current ? snapshot.items.filter((i) => i.event_id === current.id).length : 0;
  const place = draft.place_id ? snapshot.places.find((p) => p.id === draft.place_id) : undefined;

  function choosePreset(id: string) {
    const preset = presetFor(id);
    setDraft((d) => {
      const titleIsPreset = !d.title.trim() || presets.some((p) => p.title && p.title === d.title);
      return { ...d, kind: preset.id, title: titleIsPreset ? preset.title : d.title, has_list: current ? d.has_list : !!definitionFor(preset.id).list };
    });
  }

  function choosePlace(id: string) {
    setDraft((d) => {
      const next = { ...d, place_id: id };
      const chosen = snapshot.places.find((p) => p.id === id);
      const suggested = chosen ? placeSuggestion[chosen.type] : undefined;
      if (!current && d.kind === 'outro' && suggested && !d.title.trim()) {
        next.kind = suggested;
        next.title = presetFor(suggested).title;
        next.has_list = !!definitionFor(suggested).list;
      }
      return next;
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const title = draft.title.trim();
    if (!title) { setError('Escreva um título para o evento.'); return; }
    if (draft.time && !draft.date) { setError('Para definir um horário, escolha também a data.'); return; }
    if (draft.date && !/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) { setError('Data inválida.'); return; }
    const noCost = !!def.noCost;
    const individual = !noCost && draft.cost_kind === 'individual';
    const cost = noCost || individual ? null : parseCost(draft.cost);
    if (Number.isNaN(cost)) { setError('Informe uma estimativa válida ou deixe em branco.'); return; }
    let personCosts: Record<UUID, number | null> | null = null;
    if (individual) {
      personCosts = Object.fromEntries(snapshot.profiles.map((p) => [p.user_id, parseCost(draft.person_costs[p.user_id] ?? '')]));
      if (Object.values(personCosts).some((v) => Number.isNaN(v))) { setError('Informe estimativas individuais válidas ou deixe em branco.'); return; }
    }
    if (draft.place_id && !place) { setError('Esse lugar não existe mais. Escolha outro ou deixe sem lugar.'); return; }
    const preset = presetFor(draft.kind);
    const values: Record<string, unknown> = {
      title: title.slice(0, 160), kind: preset.id, category: preset.category, art: preset.art,
      expected_for: snapshot.profiles.some((p) => p.user_id === draft.expected_for) ? draft.expected_for : null,
      place_id: place ? place.id : null, date: draft.date || null, time: draft.date && draft.time ? draft.time : null,
      description: draft.description.trim().slice(0, 1500), destination: preset.id === 'viagem' ? draft.destination.trim().slice(0, 300) : '',
      cost, cost_kind: noCost ? 'person' : draft.cost_kind, person_costs: personCosts,
      niche: Object.fromEntries(def.fields.map(([key]) => [key, String(draft.niche[key] ?? '').trim().slice(0, 300)])),
      has_list: def.noList ? (current?.has_list ?? false) : draft.has_list,
      purchase_mode: draft.purchase_mode,
    };
    if (!current) Object.assign(values, { author_id: userId, group_id: snapshot.group.id, status: 'Ideia', archived: false });
    setError('');
    setSaving(true);
    try {
      await onSave('events', values, current ?? undefined);
      onDone(current ? 'Evento atualizado.' : place ? 'Evento criado em Eventos no radar.' : 'Evento criado em Ideias sem lugar.');
    } catch (err) {
      setError(SAVE_FAILED);
      onError(err);
    } finally {
      setSaving(false);
    }
  }

  const titleId = 'event-editor-title';
  return (
    <>
      <div className="dialog-head">
        <span className="eyebrow">{current ? 'AJUSTAR DO SEU JEITO' : 'UMA VONTADE JÁ É UM COMEÇO'}</span>
        <button type="button" className="icon-button" aria-label={current ? 'Cancelar edição do evento' : 'Fechar criação de evento'} onClick={onCancel}>×</button>
      </div>
      <h2 id={titleId}>{current ? 'EDITAR EVENTO.' : <>O QUE ENTROU<br />NO SEU RADAR?</>}</h2>
      <p className="muted">Só o título é obrigatório. Lugar, data, horário e estimativa são opcionais. Topo e Combinado são decisões separadas.</p>
      <section aria-label="Tipo de programa" className="preset-section">
        <p className="eyebrow">COMEÇAR COM UMA IDEIA</p>
        <div className="preset-grid">
          {presets.map((p) => (
            <button key={p.id} type="button" className={`preset${draft.kind === p.id ? ' selected' : ''}`} aria-pressed={draft.kind === p.id} onClick={() => choosePreset(p.id)}>
              <Icon name={p.art} />{p.label}
            </button>
          ))}
        </div>
      </section>
      <form className="radar-form" onSubmit={submit} noValidate>
        <label>Título
          <input name="title" required maxLength={160} value={draft.title} onChange={(e) => set('title', e.target.value)} placeholder="O que você pensou pra gente?" />
        </label>
        <fieldset>
          <legend>Quem vai gostar?</legend>
          <div className="choices">
            {snapshot.profiles.map((p) => (
              <label key={p.user_id}><input type="radio" name="expected_for" value={p.user_id} checked={draft.expected_for === p.user_id} onChange={() => set('expected_for', p.user_id)} />{profileName(snapshot, p.user_id)}</label>
            ))}
            <label><input type="radio" name="expected_for" value="" checked={draft.expected_for === ''} onChange={() => set('expected_for', '')} />Os dois</label>
          </div>
        </fieldset>
        <label>Lugar do evento
          <select name="place_id" value={draft.place_id} onChange={(e) => choosePlace(e.target.value)} aria-describedby="event-place-hint">
            <option value="">Sem lugar: ideia livre, em casa ou viagem</option>
            {snapshot.places.map((p) => <option key={p.id} value={p.id}>{p.title} · {typeLabel(p.type)}</option>)}
          </select>
        </label>
        <p id="event-place-hint" className="small muted" aria-live="polite">
          {place ? `Lugar: ${place.title}. O lugar continua no radar depois do evento.` : 'Sem lugar: o evento fica em Ideias sem lugar.'}
        </p>
        {draft.kind === 'viagem' && (
          <label>Destino da viagem
            <input name="destination" maxLength={300} value={draft.destination} onChange={(e) => set('destination', e.target.value)} placeholder="Para onde vocês querem ir?" />
          </label>
        )}
        {def.fields.length > 0 && (
          <fieldset className="cost-fields">
            <legend>{def.heading}</legend>
            {def.fields.map((field) => {
              const [key, label, kind] = field;
              const value = draft.niche[key] ?? '';
              const choices = fieldChoices(field, snapshot);
              const update = (v: string) => setDraft((d) => ({ ...d, niche: { ...d.niche, [key]: v } }));
              return (
                <label key={key}>{label}
                  {kind === 'select'
                    ? <select name={`niche_${key}`} value={choices.includes(value) ? value : choices[0]} onChange={(e) => update(e.target.value)}>
                        {choices.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    : <input name={`niche_${key}`} maxLength={300} value={value} onChange={(e) => update(e.target.value)} />}
                </label>
              );
            })}
            <p className="small muted">Detalhes opcionais. Nenhum ingresso, reserva ou pedido é feito pelo app.</p>
          </fieldset>
        )}
        <div className="form-pair">
          <label>Data opcional
            <input type="date" name="date" value={draft.date} onChange={(e) => set('date', e.target.value)} />
          </label>
          <label>Horário opcional
            <input type="time" name="time" value={draft.time} onChange={(e) => set('time', e.target.value)} aria-describedby="event-time-hint" />
          </label>
        </div>
        <p id="event-time-hint" className="small muted">Horário de São Paulo. Para informar horário, escolha uma data. Nada marca Combinado sozinho.</p>
        <label>Descrição opcional
          <textarea name="description" maxLength={1500} rows={2} value={draft.description} onChange={(e) => set('description', e.target.value)} placeholder="Um detalhe para lembrar…" />
        </label>
        {!def.noCost && (
          <fieldset className="cost-fields">
            <legend>Estimativa opcional</legend>
            <label>O valor é
              <select name="cost_kind" value={draft.cost_kind} onChange={(e) => set('cost_kind', e.target.value as CostKind)}>
                <option value="person">Por pessoa</option>
                <option value="total">Total</option>
                <option value="individual">Um valor para cada um</option>
              </select>
            </label>
            {draft.cost_kind === 'individual'
              ? <div className="form-pair">
                  {snapshot.profiles.map((p) => (
                    <label key={p.user_id}>{profileName(snapshot, p.user_id)} (R$)
                      <input type="number" min={0} max={10000000} step="0.01" inputMode="decimal" value={draft.person_costs[p.user_id] ?? ''}
                        onChange={(e) => setDraft((d) => ({ ...d, person_costs: { ...d.person_costs, [p.user_id]: e.target.value } }))} />
                    </label>
                  ))}
                </div>
              : <label>Orçamento estimado (R$)
                  <input name="cost" type="number" min={0} max={10000000} step="0.01" inputMode="decimal" value={draft.cost} onChange={(e) => set('cost', e.target.value)} />
                </label>}
            <p className="small muted">Estimado à mão para este evento. Não é preço verificado, cobrança nem compra.</p>
          </fieldset>
        )}
        {!def.noList && (
          <fieldset className="cost-fields">
            <legend>{draft.kind === 'mercado' ? 'Lista desta ida ao mercado' : draft.kind === 'cinema' ? 'Lista opcional de lanches' : 'Lista opcional deste programa'}</legend>
            <label className="filter-check"><input type="checkbox" name="has_list" checked={draft.has_list} onChange={(e) => set('has_list', e.target.checked)} />{current ? 'Este evento tem lista' : 'Criar uma lista vazia para este evento'}</label>
            {current && !draft.has_list && listItems > 0 && <p className="small muted">A lista tem {listItems} {listItems === 1 ? 'item' : 'itens'}. Eles continuam guardados e voltam se a lista for reativada.</p>}
            {draft.has_list && (
              <label>Como vão comprar
                <select name="purchase_mode" value={draft.purchase_mode} onChange={(e) => set('purchase_mode', e.target.value as RadarEvent['purchase_mode'])}>
                  {Object.entries(purchaseModes).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
            )}
            <p className="small muted">Nenhum item é adicionado sozinho e nenhum pedido é feito ou enviado.</p>
          </fieldset>
        )}
        {changedRemotely && <p className="notice" role="status">Este evento foi alterado em outra sessão depois que você abriu a edição. Ao salvar, o servidor pode recusar por conflito; seu rascunho continua aqui.</p>}
        {removedRemotely && <p className="form-error" role="alert">Este evento foi excluído em outra sessão. Não dá para salvar esta edição.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="inline-actions">
          <button className="primary wide" type="submit" disabled={saving || busy || removedRemotely}>{saving ? 'Salvando…' : current ? 'Salvar alterações' : 'Criar evento'}</button>
          {current && <button className="secondary" type="button" disabled={saving} onClick={onCancel}>Cancelar</button>}
        </div>
        <p className="small muted">Só fica salvo depois da confirmação do servidor. Se der erro, o rascunho continua aqui.</p>
      </form>
    </>
  );
}

export default EventEditor;
