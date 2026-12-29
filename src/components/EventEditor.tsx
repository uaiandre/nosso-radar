import { useState, type FormEvent } from 'react';
import type { CostKind, EntityName, RadarEvent, Snapshot, UUID, Versioned } from '../lib/types';
import { normalKey } from '../lib/categories';
import { itemBelongsToEvent } from '../lib/market';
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
export const ACTIVITIES_KEY = 'activities';
const ACTIVITIES_MAX = 300;
const NICHE_MAX_KEYS = 12;
const activitySuggestions: Record<string, string[]> = {
  restaurante: ['Almoço', 'Jantar', 'Café', 'Sobremesa'],
  cinema: ['Filme', 'Lanche', 'Jantar depois'],
  espetaculo: ['Show', 'Jantar antes', 'Drinks'],
  cultura: ['Exposição', 'Café', 'Passear por perto'],
  passeio: ['Caminhar', 'Piquenique', 'Fotos', 'Comer algo'],
  treinar: ['Treino', 'Alongamento', 'Lanche depois'],
  mercado: ['Compras', 'Café'],
  viagem: ['Passeios', 'Restaurantes', 'Descanso'],
  jogar: ['Jogar', 'Lanche'],
  'filme-casa': ['Filme', 'Série', 'Lanche'],
  gatos: ['Brincar', 'Cochilo', 'Filme'],
  outro: ['Comer', 'Passear', 'Conversar'],
};
const placeActivitySuggestions: Record<string, string[]> = {
  multiuso: ['Almoço', 'Nadar', 'Exposição', 'Compras', 'Cinema', 'Caminhar'],
  hospedagem: ['Descanso', 'Piscina', 'Café da manhã', 'Passeios'],
};

export function parseActivities(value: string | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of String(value ?? '').split(',')) {
    const label = part.replace(/\s+/g, ' ').trim();
    const key = normalKey(label);
    if (label && !seen.has(key)) { seen.add(key); result.push(label); }
  }
  return result;
}
export const formatActivities = (values: string[]) => parseActivities(values.join(',')).join(', ');

/** Passeio and treino rarely need a shopping list; existing lists stay visible. */
export const optionalListHidden = (kind: string) => kind === 'passeio' || kind === 'treinar';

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
  niche: Record<string, string>; activities: string[]; has_list: boolean; purchase_mode: RadarEvent['purchase_mode'];
}

const hasCost = (event: RadarEvent | null) =>
  !!event && (event.cost !== null || Object.values(event.person_costs ?? {}).some((v) => v !== null && v !== undefined));

function draftFrom(event: RadarEvent | null, placeId: UUID | null, snapshot: Snapshot): Draft {
  const kind = event?.kind ?? 'outro';
  return {
    kind, title: event?.title ?? '', expected_for: event?.expected_for ?? '', place_id: event ? event.place_id ?? '' : placeId ?? '',
    date: event?.date ?? '', time: event?.time?.slice(0, 5) ?? '', description: event?.description ?? '', destination: event?.destination ?? '',
    cost: event && event.cost !== null ? String(event.cost) : '', cost_kind: event?.cost_kind ?? 'person',
    person_costs: Object.fromEntries(snapshot.profiles.map((p) => [p.user_id, event?.person_costs?.[p.user_id] != null ? String(event.person_costs[p.user_id]) : ''])),
    niche: { ...(event?.niche ?? {}) }, activities: parseActivities(event?.niche?.[ACTIVITIES_KEY]), has_list: event ? event.has_list : !!definitionFor(kind).list, purchase_mode: event?.purchase_mode ?? 'juntos',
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
  const [customActivity, setCustomActivity] = useState('');
  const [costTouched, setCostTouched] = useState(false);
  const [costOpen, setCostOpen] = useState(() => hasCost(event));
  const [detailsOpen, setDetailsOpen] = useState(() => !!event && (!!event.description || definitionFor(event.kind).fields.some(([key]) => event.niche?.[key])));
  const [presetsOpen, setPresetsOpen] = useState(() => !event);
  const latest = current ? snapshot.events.find((e) => e.id === current.id) : undefined;
  const changedRemotely = !!current && !!latest && latest.version !== current.version;
  const removedRemotely = !!current && !latest;
  const def = definitionFor(draft.kind);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setCost = <K extends 'cost' | 'cost_kind'>(key: K, value: Draft[K]) => { setCostTouched(true); set(key, value); };
  const listItems = current ? snapshot.items.filter((i) => itemBelongsToEvent(i, current.id)).length : 0;
  const place = draft.place_id ? snapshot.places.find((p) => p.id === draft.place_id) : undefined;
  const tripSelections = current ? snapshot.items.filter((i) => i.trip_event_id === current.id && i.event_id !== current.id).length : 0;
  const showList = !def.noList;
  const activityChoices = parseActivities([...(place ? placeActivitySuggestions[place.type] ?? [] : []), ...(activitySuggestions[draft.kind] ?? []), ...draft.activities].join(','));
  const activityKeys = new Set(draft.activities.map(normalKey));

  function toggleActivity(label: string, on: boolean) {
    setDraft((d) => ({ ...d, activities: on ? parseActivities([...d.activities, label].join(',')) : d.activities.filter((a) => normalKey(a) !== normalKey(label)) }));
  }

  function addCustomActivity() {
    const added = parseActivities(customActivity);
    if (!added.length) return;
    setDraft((d) => ({ ...d, activities: parseActivities([...d.activities, ...added].join(',')) }));
    setCustomActivity('');
  }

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

  function buildNiche(): Record<string, string> | string {
    const niche: Record<string, string> = { ...(current?.niche ?? {}) };
    for (const [key] of def.fields) {
      const value = String(draft.niche[key] ?? '').trim().slice(0, 300);
      if (value) niche[key] = value; else delete niche[key];
    }
    const activities = formatActivities(draft.activities);
    if (activities.length > ACTIVITIES_MAX) return `As atividades passam de ${ACTIVITIES_MAX} caracteres. Remova alguma ou encurte os nomes.`;
    if (activities) niche[ACTIVITIES_KEY] = activities; else delete niche[ACTIVITIES_KEY];
    if (Object.keys(niche).length > NICHE_MAX_KEYS) {
      for (const [key, value] of Object.entries(niche)) if (!value) delete niche[key];
    }
    if (Object.keys(niche).length > NICHE_MAX_KEYS) return `Este evento já guarda ${NICHE_MAX_KEYS} detalhes, o máximo. Limpe algum detalhe antes de salvar.`;
    return niche;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const title = draft.title.trim();
    if (!title) { setError('Escreva um título para o evento.'); return; }
    if (draft.time && !draft.date) { setError('Para definir um horário, escolha também a data.'); return; }
    if (draft.date && !/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) { setError('Data inválida.'); return; }
    if (draft.place_id && !place) { setError('Esse lugar não existe mais. Escolha outro ou deixe sem lugar.'); return; }
    if (tripSelections > 0 && draft.kind !== 'mercado') {
      setError(`Esta ida tem ${tripSelections} ${tripSelections === 1 ? 'lembrete separado' : 'lembretes separados'} do Mercado. Para mudar o tipo, primeiro use “Tirar da ida” na lista do evento. Nada foi alterado.`);
      return;
    }
    const noCost = !!def.noCost;
    const costValues: Record<string, unknown> = {};
    if (!noCost && costTouched) {
      const individual = draft.cost_kind === 'individual';
      const cost = individual ? null : parseCost(draft.cost);
      if (Number.isNaN(cost)) { setCostOpen(true); setError('Informe uma estimativa válida ou deixe em branco.'); return; }
      let personCosts: Record<UUID, number | null> | null = null;
      if (individual) {
        personCosts = Object.fromEntries(snapshot.profiles.map((p) => [p.user_id, parseCost(draft.person_costs[p.user_id] ?? '')]));
        if (Object.values(personCosts).some((v) => Number.isNaN(v))) { setCostOpen(true); setError('Informe estimativas individuais válidas ou deixe em branco.'); return; }
      }
      Object.assign(costValues, { cost, cost_kind: draft.cost_kind, person_costs: personCosts });
    } else if (!current) {
      Object.assign(costValues, { cost: null, cost_kind: 'person', person_costs: null });
    }
    const niche = buildNiche();
    if (typeof niche === 'string') { setError(niche); return; }
    const preset = presetFor(draft.kind);
    const kindChanged = !current || draft.kind !== current.kind;
    const values: Record<string, unknown> = {
      title: title.slice(0, 160), ...(kindChanged ? { kind: preset.id, category: preset.category, art: preset.art } : {}),
      expected_for: snapshot.profiles.some((p) => p.user_id === draft.expected_for) ? draft.expected_for : null,
      place_id: place ? place.id : null, date: draft.date || null, time: draft.date && draft.time ? draft.time : null,
      description: draft.description.trim().slice(0, 1500), destination: draft.kind === 'viagem' ? draft.destination.trim().slice(0, 300) : (current && !kindChanged ? current.destination : ''),
      ...costValues,
      niche,
      has_list: showList ? draft.has_list : (current?.has_list ?? false),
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
  const presetGrid = (
    <div className="preset-grid">
      {current && !presets.some((p) => p.id === draft.kind) && <button type="button" className="preset selected" aria-pressed={true} onClick={() => set('kind', current.kind)}>Tipo existente: {current.kind}</button>}
      {presets.map((p) => (
        <button key={p.id} type="button" className={`preset${draft.kind === p.id ? ' selected' : ''}`} aria-pressed={draft.kind === p.id} onClick={() => choosePreset(p.id)}>
          <Icon name={p.art} />{p.label}
        </button>
      ))}
    </div>
  );
  return (
    <>
      <div className="dialog-head">
        <span className="eyebrow">{current ? 'AJUSTAR DO SEU JEITO' : 'UMA VONTADE JÁ É UM COMEÇO'}</span>
        <button type="button" className="icon-button" aria-label={current ? 'Cancelar edição do evento' : 'Fechar criação de evento'} onClick={onCancel}>×</button>
      </div>
      <h2 id={titleId}>{current ? 'EDITAR EVENTO.' : <>O QUE ENTROU<br />NO SEU RADAR?</>}</h2>
      <p className="muted">Só o título é obrigatório. Topo e Combinado são decisões separadas.</p>
      <details className="ux-options preset-section" open={presetsOpen} onToggle={(e) => setPresetsOpen(e.currentTarget.open)}>
        <summary>Tipo de programa: {current && draft.kind === current.kind && !presets.some((p) => p.id === draft.kind) ? draft.kind : presetFor(draft.kind).label}</summary>
        {presetGrid}
      </details>
      <form className="radar-form" onSubmit={submit} noValidate>
        <label>Título
          <input name="title" required maxLength={160} value={draft.title} onChange={(e) => set('title', e.target.value)} placeholder="O que você pensou pra gente?" />
        </label>
        <label>Lugar do evento
          <select name="place_id" value={draft.place_id} onChange={(e) => choosePlace(e.target.value)} aria-describedby="event-place-hint">
            <option value="">Sem lugar: ideia livre, em casa ou viagem</option>
            {snapshot.places.map((p) => <option key={p.id} value={p.id}>{p.title} · {typeLabel(p.type)}</option>)}
          </select>
        </label>
        <p id="event-place-hint" className={place ? 'notice' : 'small muted'} aria-live="polite">
          {place ? <><Icon name="pin" /> Vinculado a {place.title} · {typeLabel(place.type)}. O lugar continua no radar depois do evento.</> : 'Sem lugar: o evento fica em Ideias sem lugar.'}
        </p>
        {draft.kind === 'viagem' && (
          <label>Destino da viagem
            <input name="destination" maxLength={300} value={draft.destination} onChange={(e) => set('destination', e.target.value)} placeholder="Para onde vocês querem ir?" />
          </label>
        )}
        <fieldset>
          <legend>Atividades opcionais</legend>
          <div className="activity-choices">
            {activityChoices.map((a) => (
              <label key={normalKey(a)}><input type="checkbox" checked={activityKeys.has(normalKey(a))} onChange={(e) => toggleActivity(a, e.target.checked)} />{a}</label>
            ))}
          </div>
          <div className="form-pair">
            <label>Outra atividade
              <input name="custom_activity" maxLength={ACTIVITIES_MAX} value={customActivity} onChange={(e) => setCustomActivity(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomActivity(); } }} placeholder="Ex.: sorvete" />
            </label>
            <button type="button" className="secondary" disabled={!customActivity.trim()} onClick={addCustomActivity}>Adicionar atividade</button>
          </div>
          <p className="small muted">Marque quantas quiser, ou nenhuma. Nada é reservado.</p>
        </fieldset>
        <div className="form-pair">
          <label>Data opcional
            <input type="date" name="date" value={draft.date} onChange={(e) => set('date', e.target.value)} />
          </label>
          <label>Horário opcional
            <input type="time" name="time" value={draft.time} onChange={(e) => set('time', e.target.value)} aria-describedby="event-time-hint" />
          </label>
        </div>
        <p id="event-time-hint" className="small muted">Horário de São Paulo. Para informar horário, escolha uma data. Nada marca Combinado sozinho.</p>
        <fieldset>
          <legend>Quem vai gostar?</legend>
          <div className="choices">
            {snapshot.profiles.map((p) => (
              <label key={p.user_id}><input type="radio" name="expected_for" value={p.user_id} checked={draft.expected_for === p.user_id} onChange={() => set('expected_for', p.user_id)} />{profileName(snapshot, p.user_id)}</label>
            ))}
            <label><input type="radio" name="expected_for" value="" checked={draft.expected_for === ''} onChange={() => set('expected_for', '')} />Os dois</label>
          </div>
        </fieldset>
        <details className="ux-options" open={detailsOpen} onToggle={(e) => setDetailsOpen(e.currentTarget.open)}>
          <summary>{def.fields.length ? `${def.heading} (opcional)` : 'Descrição (opcional)'}</summary>
          <label>Descrição
            <textarea name="description" maxLength={1500} rows={2} value={draft.description} onChange={(e) => set('description', e.target.value)} placeholder="Um detalhe para lembrar…" />
          </label>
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
          {def.fields.length > 0 && <p className="small muted">Nenhum ingresso, reserva ou pedido é feito pelo app.</p>}
        </details>
        {!def.noCost && (
          <details className="ux-options" open={costOpen} onToggle={(e) => setCostOpen(e.currentTarget.open)}>
            <summary>Custo estimado (opcional)</summary>
            <fieldset className="cost-fields">
              <legend>Estimativa</legend>
              <label>O valor é
                <select name="cost_kind" value={draft.cost_kind} onChange={(e) => setCost('cost_kind', e.target.value as CostKind)}>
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
                          onChange={(e) => { setCostTouched(true); setDraft((d) => ({ ...d, person_costs: { ...d.person_costs, [p.user_id]: e.target.value } })); }} />
                      </label>
                    ))}
                  </div>
                : <label>Orçamento estimado (R$)
                    <input name="cost" type="number" min={0} max={10000000} step="0.01" inputMode="decimal" value={draft.cost} onChange={(e) => setCost('cost', e.target.value)} />
                  </label>}
              <p className="small muted">Estimado à mão. Não é preço verificado, cobrança nem compra. Fechar esta seção não apaga o valor.</p>
            </fieldset>
          </details>
        )}
        {showList && (
          <details className="ux-options" open={draft.has_list || listItems > 0 || undefined}>
            <summary>{draft.kind === 'mercado' ? 'Lista desta ida ao mercado' : 'Lista de preparação (opcional)'}</summary>
            <fieldset className="cost-fields">
              <legend>{draft.kind === 'mercado' ? 'Separar o que comprar' : draft.kind === 'cinema' ? 'Lanches e o que levar' : 'O que levar ou comprar'}</legend>
              <label className="filter-check"><input type="checkbox" name="has_list" checked={draft.has_list} onChange={(e) => set('has_list', e.target.checked)} />
                {draft.kind === 'mercado' ? 'Usar lista nesta ida (permite separar lembretes do Mercado)' : current ? 'Este evento tem lista' : 'Criar uma lista vazia para este evento'}
              </label>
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
          </details>
        )}
        {tripSelections > 0 && draft.kind !== 'mercado' && <p className="notice" role="status">Esta ida tem {tripSelections} {tripSelections === 1 ? 'lembrete separado' : 'lembretes separados'} do Mercado. Para mudar o tipo, tire esses lembretes da ida antes; eles não são apagados.</p>}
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
