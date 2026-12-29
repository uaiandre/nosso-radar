import { useEffect, useMemo, useRef, useState } from 'react';
import { normalizeCategories, placeGroups, placeGroupsFor, placeMatchesQuery, sameCategory, type PlaceGroup } from '../lib/categories';
import type { PageProps, Place, RadarEvent, UUID } from '../lib/types';
import RadarMap, { type RadarMapBounds } from './RadarMap';
import EventDetail, { CarinhoBadge, TopoButton, expectation, interestedIn } from './EventDetail';
import EventEditor, { eventEstimate } from './EventEditor';
import PlaceEditor, {
  Avatar, AuthorLine, Icon, RadarDialog, cuisineLabel, cuisines, foodTypes, formatDate, hasPoint, placeDraftFrom,
  placeReference, placeTypes, profileName, typeLabel, veganLabel, veganOptions, type AvatarUrl, type PlaceDraft,
} from './PlaceEditor';
import './radar.css';
import { PetArt, petFor } from './Pets';

export type RadarPageProps = PageProps & {
  focusEventId?: string | null;
  onFocusHandled?: () => void;
  focusPlaceId?: string | null;
  onPlaceFocusHandled?: () => void;
  avatarUrl?: AvatarUrl;
};

const regions: [string, string][] = [['sp', 'São Paulo'], ['osasco', 'Osasco'], ['abc', 'ABC'], ['guarulhos', 'Guarulhos']];
interface Filters { type: string; category: string; cuisine: string; vegan: string; area: boolean }
const emptyFilters: Filters = { type: '', category: '', cuisine: '', vegan: '', area: false };

type DialogState =
  | { kind: 'event-new'; placeId: UUID | null }
  | { kind: 'place'; base: Place | null; draft: PlaceDraft; notice?: string }
  | null;
type Picking = null | { mode: 'new' } | { mode: 'relocate'; base: Place | null; draft: PlaceDraft };

const isActive = (e: RadarEvent) => !e.archived && e.status !== 'Fizemos';
const inBounds = (p: Place, b: RadarMapBounds) =>
  hasPoint(p) && p.lat! >= b.south && p.lat! <= b.north && (b.west <= b.east ? p.lng! >= b.west && p.lng! <= b.east : p.lng! >= b.west || p.lng! <= b.east);

export function RadarPage(props: RadarPageProps) {
  const { snapshot, userId, busy, onSave, onDelete, onError, onSeen, onInterest, focusEventId, onFocusHandled, focusPlaceId, onPlaceFocusHandled, avatarUrl } = props;
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [region, setRegion] = useState('sp');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<PlaceGroup | ''>('');
  const [bounds, setBounds] = useState<RadarMapBounds | null>(null);
  const [selectedId, setSelectedId] = useState<UUID | null>(null);
  const [detailId, setDetailId] = useState<UUID | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [picking, setPicking] = useState<Picking>(null);
  const [showAllPlaces, setShowAllPlaces] = useState(false);
  const [showAllEvents, setShowAllEvents] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [status, setStatus] = useState('');
  const [seenPending, setSeenPending] = useState<UUID | null>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);

  const places = snapshot.places;
  const events = snapshot.events;
  const findPlace = (id: UUID | null) => (id ? places.find((p) => p.id === id) : undefined);
  const selected = findPlace(selectedId) ?? null;
  const detail = detailId ? events.find((e) => e.id === detailId) ?? null : null;
  const others = snapshot.profiles.filter((p) => p.user_id !== userId);

  useEffect(() => {
    if (!focusEventId) return;
    if (events.some((e) => e.id === focusEventId)) { setDialog(null); setDetailId(focusEventId); }
    onFocusHandled?.();
  }, [focusEventId, events, onFocusHandled]);

  useEffect(() => {
    if (!focusPlaceId) return;
    if (places.some((p) => p.id === focusPlaceId)) { setDialog(null); setDetailId(null); setPicking(null); selectPlace(focusPlaceId, { resetFilters: true, scroll: true }); }
    onPlaceFocusHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPlaceId, places, onPlaceFocusHandled]);

  useEffect(() => { if (detailId && !detail) setDetailId(null); }, [detailId, detail]);
  useEffect(() => { if (selectedId && !selected) setSelectedId(null); }, [selectedId, selected]);

  const filterKey = JSON.stringify([filters, query, group]);
  useEffect(() => setShowAllPlaces(false), [filterKey]);

  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); cancelPicking(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const categories = useMemo(() => normalizeCategories(places.flatMap((p) => p.categories)).sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' })), [places]);
  const eventCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const e of events) if (e.place_id && isActive(e)) counts[e.place_id] = (counts[e.place_id] ?? 0) + 1;
    return counts;
  }, [events]);
  const typeFiltered = places.filter((p) =>
    (!filters.type || p.type === filters.type)
    && (!filters.category || p.categories.some((c) => sameCategory(c, filters.category)))
    && (!filters.cuisine || p.cuisine === filters.cuisine)
    && (!filters.vegan || (foodTypes.includes(p.type) && p.vegan === filters.vegan)));
  const inArea = filters.area && bounds ? typeFiltered.filter((p) => inBounds(p, bounds)) : typeFiltered;
  const searched = inArea.filter((p) => placeMatchesQuery(p, query, typeLabel(p.type)));
  const groupCount = (g: PlaceGroup) => searched.filter((p) => placeGroupsFor(p).includes(g)).length;
  const listed = group ? searched.filter((p) => placeGroupsFor(p).includes(group)) : searched;
  const visiblePlaces = showAllPlaces ? listed : listed.slice(0, 5);
  const mapPlaces = typeFiltered.filter(hasPoint);
  const activeFilters = [filters.type, filters.category, filters.cuisine, filters.vegan, filters.area].filter(Boolean).length;
  const filtering = activeFilters > 0;
  const listFiltering = filtering || !!query.trim() || !!group;

  const linked = events.filter((e) => isActive(e) && e.place_id && findPlace(e.place_id));
  const homeEvents = showAllEvents ? linked : linked.slice(0, 3);
  const freeIdeas = events.filter((e) => isActive(e) && !findPlace(e.place_id));
  const archived = events.filter((e) => e.archived);
  const fresh = places.filter((p) => p.author_id !== userId && !snapshot.seen.some((s) => s.place_id === p.id && s.user_id === userId));

  useEffect(() => { if (linked.length <= 3) setShowAllEvents(false); }, [linked.length]);

  async function markSeen(place: Place) {
    if (place.author_id === userId || snapshot.seen.some((s) => s.place_id === place.id && s.user_id === userId)) return;
    setSeenPending(place.id);
    try { await onSeen(place.id); } catch (err) { onError(err); } finally { setSeenPending(null); }
  }

  function selectPlace(id: UUID, opts: { resetFilters?: boolean; scroll?: boolean } = {}) {
    const place = findPlace(id);
    if (!place) return;
    if (opts.resetFilters) { setFilters(emptyFilters); setQuery(''); setGroup(''); }
    setSelectedId(place.id);
    void markSeen(place);
    requestAnimationFrame(() => {
      if (opts.scroll) sceneRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
      sheetRef.current?.focus({ preventScroll: !opts.scroll });
    });
  }

  function openDetail(id: UUID) { setDialog(null); setDetailId(id); }
  function openNewEvent(placeId: UUID | null) { setDetailId(null); setDialog({ kind: 'event-new', placeId }); }
  function openPlaceEditor(place: Place | null, point?: { lat: number; lng: number } | null, notice?: string) {
    setDetailId(null);
    setDialog({ kind: 'place', base: place, draft: placeDraftFrom(place, point), notice });
  }

  function startPicking() { setDialog(null); setDetailId(null); setPicking({ mode: 'new' }); setStatus('Toque ou clique no ponto do mapa. Esc ou Cancelar para sair.'); }
  function cancelPicking() {
    const current = picking;
    setPicking(null);
    if (current?.mode === 'relocate') {
      setDialog({ kind: 'place', base: current.base, draft: current.draft, notice: 'Seleção cancelada. O ponto e os dados anteriores foram mantidos.' });
    } else setStatus('Marcação cancelada.');
  }
  function acceptPoint(lat: number, lng: number) {
    const point = { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
    const current = picking;
    setPicking(null);
    setStatus('');
    if (current?.mode === 'relocate') {
      setDialog({ kind: 'place', base: current.base, draft: { ...current.draft, lat: String(point.lat), lng: String(point.lng) }, notice: 'Novo ponto no rascunho. Salve o lugar para confirmar.' });
    } else openPlaceEditor(null, point);
  }

  function finish(message: string) { setDialog(null); setStatus(message); }

  const eventCount = (placeId: UUID) => eventCounts[placeId] ?? 0;

  return (
    <div className="radar-root">
      <div className="heading-row">
        <div><h2>NO NOSSO RADAR</h2><p>Lugares no mapa. Eventos dentro de cada lugar.</p></div>
        <div className="inline-actions">
          <button type="button" className="primary" disabled={!!picking} onClick={() => openNewEvent(null)}><Icon name="plus" />Criar ideia</button>
          <button type="button" className="secondary" disabled={!!picking} onClick={() => openPlaceEditor(null)}>Adicionar lugar</button>
        </div>
      </div>
      <p className="radar-status" role="status" aria-live="polite">{status}</p>

      {linked.length > 0 && (
        <section id="home-events" className="home-events" aria-labelledby="home-events-title">
          <div className="home-events-head">
            <h2 id="home-events-title">Eventos no radar <span>{linked.length}</span></h2>
            {linked.length > 3 && (
              <button type="button" className="text-button" aria-expanded={showAllEvents} aria-controls="home-event-list" onClick={() => setShowAllEvents((v) => !v)}>
                {showAllEvents ? 'Ver menos' : 'Ver todos'}
              </button>
            )}
          </div>
          <ul id="home-event-list" className="event-list home-event-list">
            {homeEvents.map((e) => {
              const place = findPlace(e.place_id)!;
              return (
                <li key={e.id}>
                  <article className="home-event-row">
                    <Avatar snapshot={snapshot} userId={e.author_id} avatarUrl={avatarUrl} />
                    <div className="home-event-main">
                      <button type="button" className="home-event-open" onClick={() => openDetail(e.id)}>{e.title}</button>
                      <span className="home-event-sub">
                        <span className="home-event-place">{place.title}</span>
                        <span className="home-event-date">Ideia de {profileName(snapshot, e.author_id)} · {formatDate(e.date)}{e.time ? ` · ${e.time.slice(0, 5)}` : ''}</span>
                      </span>
                    </div>
                    <span className="home-event-status">{e.status}</span>
                    <div className="home-event-actions">
                      <CarinhoBadge snapshot={snapshot} eventId={e.id} />
                      <TopoButton event={e} userId={userId} snapshot={snapshot} onInterest={onInterest} onError={onError} className="topo mini-topo" busy={busy} />
                      <button type="button" className="text-button mini-place-link" aria-label={`Ver lugar: ${place.title}`} onClick={() => selectPlace(place.id, { resetFilters: true, scroll: true })}>Ver lugar</button>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {fresh.length > 0 && (
        <section id="new-markings" className="markings-feed" aria-labelledby="new-markings-title">
          <h2 id="new-markings-title">{fresh.length === 1 ? 'Novo lugar' : 'Novos lugares'}{others.length === 1 ? ` de ${profileName(snapshot, others[0].user_id)}` : ''}</h2>
          <ul className="marking-list">
            {fresh.map((p) => (
              <li key={p.id} className="marking-item">
                <Avatar snapshot={snapshot} userId={p.author_id} avatarUrl={avatarUrl} />
                <span><strong>{p.title}</strong><small>{typeLabel(p.type)}{hasPoint(p) ? '' : ' · sem ponto no mapa'}</small></span>
                <button type="button" className="text-button" aria-label={`Ver lugar: ${p.title}`} onClick={() => selectPlace(p.id, { resetFilters: true, scroll: true })}><Icon name="pin" />Ver lugar</button>
                <button type="button" className="text-button" disabled={seenPending === p.id} aria-label={`Marcar como visto: ${p.title}`} onClick={() => markSeen(p)}>{seenPending === p.id ? 'Salvando…' : 'Visto'}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="map-layout" aria-label="Mapa dos nossos lugares">
        <div className="map-toolbar">
          <div><span className="eyebrow">SÃO PAULO & ARREDORES</span><h3>O PRÓXIMO PONTO DE ENCONTRO.</h3></div>
          <a className="text-button list-jump" href="#place-list">Ver em lista</a>
        </div>
        <details className="radar-filters">
          <summary>Filtros do mapa{activeFilters ? <span className="filter-count">{activeFilters} {activeFilters === 1 ? 'ativo' : 'ativos'}</span> : null}</summary>
          <div className="place-filters">
            <label>Região do mapa
              <select value={region} onChange={(e) => setRegion(e.target.value)}>
                {regions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>Tipo de lugar
              <select value={filters.type} onChange={(e) => setFilters((f) => ({ ...f, type: e.target.value }))}>
                <option value="">Todos os tipos</option>
                {placeTypes.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label>Categoria
              <select value={filters.category} onChange={(e) => setFilters((f) => ({ ...f, category: e.target.value }))}>
                <option value="">Todas</option>
                {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label>Culinária
              <select value={filters.cuisine} onChange={(e) => setFilters((f) => ({ ...f, cuisine: e.target.value }))}>
                <option value="">Todas as culinárias</option>
                {cuisines.slice(1).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label>Opção vegana
              <select value={filters.vegan} onChange={(e) => setFilters((f) => ({ ...f, vegan: e.target.value }))}>
                <option value="">Todas</option>
                {veganOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="filter-check">
              <input type="checkbox" checked={filters.area} onChange={(e) => setFilters((f) => ({ ...f, area: e.target.checked }))} />
              Só a área vista no mapa
            </label>
            {filtering && <button type="button" className="text-button" onClick={() => setFilters(emptyFilters)}>Limpar filtros</button>}
          </div>
        </details>
        {filters.area && !bounds && <p className="small muted">A área vista aparece quando o mapa carregar. Até lá a lista ignora este filtro.</p>}

        <div ref={sceneRef} className={`radar-scene${selected && !picking ? ' has-selection' : ''}`}>
          <div className="radar-canvas">
            <div className="radar-map-host" role="region" aria-label="Mapa navegável">
              <RadarMap places={mapPlaces} profiles={snapshot.profiles} avatarUrl={avatarUrl} selectedId={selectedId} picking={!!picking}
                onSelect={(id) => { if (!picking) selectPlace(id); }} onPick={acceptPoint} onBounds={setBounds} region={region} eventCounts={eventCounts} />
            </div>
            <div className="map-mark-tools">
              {picking
                ? <>
                    <button type="button" className="primary" aria-pressed="true" onClick={cancelPicking}>Cancelar</button>
                    {picking.mode === 'new' && <button type="button" className="secondary" onClick={() => { setPicking(null); openPlaceEditor(null); }}>Informar manualmente</button>}
                    <p>Toque ou clique no ponto desejado. Pelo teclado, informe as coordenadas manualmente.</p>
                  </>
                : <button type="button" className="primary" aria-pressed="false" onClick={startPicking}><Icon name="plus" />Marcar lugar</button>}
            </div>
          </div>
          {selected && !picking && (
            <PlaceSheet place={selected} props={props} sheetRef={sheetRef}
              onClose={() => setSelectedId(null)} onOpenEvent={openDetail} onNewEvent={() => openNewEvent(selected.id)}
              onEdit={() => openPlaceEditor(selected)} />
          )}
        </div>

        <details className="radar-help">
          <summary>Sobre o mapa e privacidade</summary>
          <p className="small muted">Mapa público, precisa de internet. O provedor recebe seu IP e a região vista, nunca os textos ou avatares daqui.</p>
          <p className="small muted">O número no marcador conta eventos ativos do lugar; o círculo rosa grande agrupa lugares próximos. A lista funciona mesmo sem o mapa.</p>
        </details>
        <div className="place-list-head">
          <div className="pet-heading"><PetArt pet="saturno" size={40} /><h3>OS NOSSOS LUGARES</h3></div>
          <span className="muted small" aria-live="polite">{listed.length > 5 && !showAllPlaces ? `5 de ${listed.length} lugares` : `${listed.length} ${listed.length === 1 ? 'lugar' : 'lugares'}`}</span>
        </div>
        <div className="place-list-tools">
          <label className="place-search">Buscar lugar
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nome, categoria ou tipo" />
          </label>
          <div className="place-groups" role="group" aria-label="Grupos de lugares">
            <button type="button" aria-pressed={group === ''} onClick={() => setGroup('')}>Todos</button>
            {placeGroups.map(([g, label]) => (
              <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(group === g ? '' : g)}>
                {label}<span className="group-count">{groupCount(g)}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="place-list" id="place-list" tabIndex={-1}>
          {listed.length
            ? visiblePlaces.map((p) => {
                const count = eventCount(p.id);
                const reference = placeReference(p);
                const food = foodTypes.includes(p.type) ? [cuisineLabel(p.cuisine), veganLabel(p)].filter(Boolean).join(' · ') : '';
                return (
                  <button key={p.id} type="button" className={`place-list-item${selectedId === p.id ? ' selected' : ''}`} aria-pressed={selectedId === p.id}
                    onClick={() => selectPlace(p.id, { scroll: true })}>
                    <Avatar snapshot={snapshot} userId={p.author_id} avatarUrl={avatarUrl} />
                    <span>
                      <strong>{p.title}</strong>
                      <small><span className="place-type" data-type={p.type}>{typeLabel(p.type)}</span>{p.categories.length ? ` · ${normalizeCategories(p.categories).join(' · ')}` : ''}{reference ? ` · ${reference}` : ''}</small>
                      <small>{food ? `${food} · ` : ''}{count} {count === 1 ? 'evento ativo' : 'eventos ativos'} · {hasPoint(p) ? 'Ponto no mapa' : 'Sem ponto no mapa'}</small>
                    </span>
                    <Icon name="pin" />
                  </button>
                );
              })
            : <div className="empty radar-empty"><h3>{places.length ? 'NENHUM LUGAR NESTE FILTRO.' : 'A CIDADE ESTÁ CHEIA DE POSSIBILIDADES.'}</h3>
                <p>{places.length ? 'Tente outra busca, grupo ou filtro.' : 'Guarde uma casa, um café ou um passeio. Sem marcar data.'}</p></div>}
          {listed.length > 5 && (
            <button type="button" className="text-button place-list-toggle" aria-expanded={showAllPlaces} aria-controls="place-list" onClick={() => setShowAllPlaces((v) => !v)}>
              {showAllPlaces ? 'Recolher' : `Ver todos (${listed.length})`}
            </button>
          )}
          {listFiltering && <p className="small muted">Ideias sem lugar continuam logo abaixo.</p>}
        </div>
      </section>

      <section id="free-ideas" className="unplaced-events" aria-labelledby="free-ideas-title">
        <div className="heading-row"><div><h2 id="free-ideas-title">IDEIAS SEM LUGAR</h2><p>Viagens e vontades ainda sem endereço.</p></div></div>
        {freeIdeas.length
          ? <div className="plan-grid">{freeIdeas.map((e) => <EventCard key={e.id} event={e} props={props} onOpen={() => openDetail(e.id)} />)}</div>
          : <div className="empty radar-empty"><h3>{events.length ? 'TODA IDEIA JÁ TEM LUGAR.' : 'O PRIMEIRO EVENTO É DE VOCÊS.'}</h3><p>Uma vontade já vale. Crie uma ideia sem lugar ou guarde um lugar no mapa.</p></div>}
      </section>

      {archived.length > 0 && (
        <section className="archived-events" aria-labelledby="archived-title">
          <button id="archived-title" type="button" className="text-button" aria-expanded={showArchived} aria-controls="archived-list" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Esconder arquivados' : `Ver arquivados (${archived.length})`}
          </button>
          {showArchived && (
            <ul id="archived-list" className="event-list">
              {archived.map((e) => (
                <li key={e.id}><article className="mini-event done"><h4 className="mini-event-title"><button type="button" className="mini-event-open" onClick={() => openDetail(e.id)}>{e.title}</button></h4>
                  <p className="mini-event-meta">{findPlace(e.place_id)?.title ?? 'Sem lugar'} · {e.status} · arquivado</p></article></li>
              ))}
            </ul>
          )}
        </section>
      )}

      {detail && (
        <EventDetail key={detail.id} {...props} event={detail} avatarUrl={avatarUrl} onClose={() => setDetailId(null)}
          onShowPlace={(placeId) => { setDetailId(null); selectPlace(placeId, { resetFilters: true, scroll: true }); }} />
      )}
      {dialog?.kind === 'event-new' && (
        <RadarDialog labelledBy="event-editor-title" onClose={() => setDialog(null)}>
          <EventEditor snapshot={snapshot} userId={userId} busy={busy} event={null} initialPlaceId={dialog.placeId}
            onSave={onSave} onError={onError} onDone={finish} onCancel={() => setDialog(null)} />
        </RadarDialog>
      )}
      {dialog?.kind === 'place' && (
        <RadarDialog labelledBy="place-editor-title" onClose={() => setDialog(null)}>
          <PlaceEditor key={`${dialog.base?.id ?? 'new'}:${dialog.draft.lat}:${dialog.draft.lng}:${dialog.notice ?? ''}`}
            snapshot={snapshot} userId={userId} busy={busy} place={dialog.base} initialDraft={dialog.draft} notice={dialog.notice}
            onSave={onSave} onDelete={onDelete} onError={onError}
            onDone={(message) => {
              finish(message);
            }}
            onCancel={() => setDialog(null)}
            onRequestPoint={(draft) => {
              setDialog(null);
              setSelectedId(null);
              setPicking({ mode: 'relocate', base: dialog.base, draft });
              setStatus('Escolha o novo ponto no mapa. Esc ou Cancelar mantém o ponto anterior.');
              requestAnimationFrame(() => sceneRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' }));
            }} />
        </RadarDialog>
      )}
    </div>
  );
}

function EventCard({ event, props, onOpen }: { event: RadarEvent; props: RadarPageProps; onOpen: () => void }) {
  const { snapshot, userId, onInterest, onError, busy, avatarUrl } = props;
  const estimate = eventEstimate(event, snapshot);
  const interested = interestedIn(snapshot, event.id);
  return (
    <article className="plan-card">
      <div className={`card-art ${event.art}`}>
        <span className="art-label">{event.category.toUpperCase()}</span><Icon name={event.art} /><span className="card-status">{event.status}</span>
      </div>
      <div className="card-body">
        <AuthorLine snapshot={snapshot} userId={event.author_id} label="Ideia de" avatarUrl={avatarUrl} />
        <p className="expectation"><Icon name="spark" />{expectation(snapshot, event)}</p>
        <CarinhoBadge snapshot={snapshot} eventId={event.id} />
        <h3>{event.title}</h3>
        <p className="meta"><Icon name={event.date ? 'calendario' : 'planos'} />{formatDate(event.date)}{event.time ? ` · ${event.time.slice(0, 5)}` : ''}</p>
        {event.destination && <p className="meta">Destino: {event.destination}</p>}
        {estimate && <p className="event-budget">{estimate}</p>}
        <div className="interest-row">
          {snapshot.profiles.map((p) => (
            <span key={p.user_id} className={`interest${interested.includes(p.user_id) ? ' yes' : ''}`}>{profileName(snapshot, p.user_id)} {interested.includes(p.user_id) ? '· Topo!' : '· ainda não marcou'}</span>
          ))}
        </div>
        <div className="card-actions">
          <TopoButton event={event} userId={userId} snapshot={snapshot} onInterest={onInterest} onError={onError} busy={busy} />
          <button type="button" className="text-button" onClick={onOpen}>Ver evento ↗</button>
        </div>
      </div>
    </article>
  );
}

function mapsLink(p: Place) {
  if (hasPoint(p)) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.lat},${p.lng}`)}`;
  return p.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.address)}` : '';
}

function PlaceSheet({ place, props, sheetRef, onClose, onOpenEvent, onNewEvent, onEdit }:
  { place: Place; props: RadarPageProps; sheetRef: React.RefObject<HTMLElement | null>; onClose: () => void; onOpenEvent: (id: UUID) => void; onNewEvent: () => void; onEdit: () => void }) {
  const { snapshot, userId, onInterest, onError, busy, avatarUrl } = props;
  const link = mapsLink(place);
  const reference = placeReference(place);
  const atPlace = snapshot.events.filter((e) => e.place_id === place.id && !e.archived);
  const active = atPlace.filter((e) => e.status !== 'Fizemos');
  const done = atPlace.filter((e) => e.status === 'Fizemos');
  const food = foodTypes.includes(place.type);

  const mini = (e: RadarEvent) => {
    const finished = e.status === 'Fizemos';
    const estimate = eventEstimate(e, snapshot);
    const who = interestedIn(snapshot, e.id);
    return (
      <li key={e.id}>
        <article className={`mini-event${finished ? ' done' : ''}`} data-status={e.status}>
          <h4 className="mini-event-title"><button type="button" className="mini-event-open" onClick={() => onOpenEvent(e.id)}>{e.title}</button></h4>
          <p className="mini-event-meta">Ideia de {profileName(snapshot, e.author_id)} · {finished ? `Fizemos · ${e.completed_at ? new Date(e.completed_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : ''}` : `${formatDate(e.date)}${e.time ? ` · ${e.time.slice(0, 5)}` : ''} · ${e.status}`}</p>
          {estimate && <p className="event-budget">{estimate}</p>}
          <CarinhoBadge snapshot={snapshot} eventId={e.id} />
          <p className="mini-event-interest small muted">{who.length ? `Topo: ${who.map((id) => profileName(snapshot, id)).join(' e ')}` : 'Ninguém marcou Topo ainda'}</p>
          {!finished && <div className="mini-event-actions"><TopoButton event={e} userId={userId} snapshot={snapshot} onInterest={onInterest} onError={onError} className="topo mini-topo" busy={busy} /></div>}
        </article>
      </li>
    );
  };

  return (
    <section ref={sheetRef} className="place-sheet" tabIndex={-1} aria-label={`Detalhes do lugar ${place.title}`}>
      <div className="sheet-grip" aria-hidden="true" />
      <div className="dialog-head">
        <span className="eyebrow">LUGAR NO NOSSO RADAR</span>
        <button type="button" className="icon-button" aria-label="Fechar detalhes do lugar" onClick={onClose}>×</button>
      </div>
      <AuthorLine snapshot={snapshot} userId={place.author_id} label="Lugar adicionado por" avatarUrl={avatarUrl} />
      <div className="place-title-row"><h3>{place.title}</h3><PetArt pet={petFor(place.id)} size={44} /></div>
      <div className="place-tags">
        <span className="place-type tag" data-type={place.type}>{typeLabel(place.type)}</span>
        {normalizeCategories(place.categories).map((c) => <span key={c} className="tag">{c}</span>)}
        {food && place.cuisine && <span className="tag">{cuisineLabel(place.cuisine)}</span>}
        {food && <span className="tag vegan-tag" data-vegan={place.vegan}>{veganLabel(place)}</span>}
      </div>
      {place.description && <p className="place-description">{place.description}</p>}
      {reference && <><p className="place-price">{reference}</p><p className="small muted">Digitado por vocês, não verificado.</p></>}
      {place.address && <p className="place-address"><Icon name="pin" />{place.address}</p>}
      {!hasPoint(place) && <p className="small muted">Sem ponto no mapa. Edite o lugar para escolher um.</p>}
      <div className="place-actions">
        <button type="button" className="primary" onClick={onNewEvent}><Icon name="plus" />Criar evento aqui</button>
      </div>
      <section className="place-events" aria-labelledby="place-events-title">
        <h4 id="place-events-title" className="eyebrow">EVENTOS NESTE LUGAR</h4>
        <p className="eyebrow">ATIVOS ({active.length})</p>
        {active.length ? <ul className="event-list">{active.map(mini)}</ul> : <p className="small muted">Nenhum evento ativo aqui.</p>}
        <p className="eyebrow">CONCLUÍDOS ({done.length})</p>
        {done.length ? <ul className="event-list">{done.map(mini)}</ul> : <p className="small muted">Nenhum ainda.</p>}
      </section>
      <div className="place-actions">
        {link && <>
          <a className="secondary external-map" href={link} target="_blank" rel="noopener noreferrer" aria-describedby="google-maps-notice">Abrir no Google Maps ↗</a>
          <small id="google-maps-notice" className="muted">Ao abrir, o endereço ou as coordenadas deste lugar são enviados ao Google.</small>
        </>}
        <button type="button" className="text-button" onClick={onEdit}>Editar ou excluir lugar</button>
      </div>
    </section>
  );
}

export default RadarPage;
