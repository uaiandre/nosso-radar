import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ExpressionSpecification,
  LayerSpecification,
  Map as MapLibreMap,
  MapMouseEvent,
  Marker as MapLibreMarker,
  StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Place, Profile } from '../lib/types';
import './radar-map.css';

type MapLib = typeof import('maplibre-gl');

export interface RadarMapBounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

export interface RadarMapProps {
  places: Place[];
  profiles: Profile[];
  avatarUrl?: (userId: string) => string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onPick?: (lat: number, lng: number) => void;
  picking: boolean;
  onBounds?: (b: RadarMapBounds) => void;
  region?: string;
  eventCounts?: Readonly<Record<string, number>>;
}

interface View {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

// CSP: connect-src https://tiles.openfreemap.org (TileJSON, tiles, glyphs) and worker-src 'self'.
// The worker is the CSP build served from our own origin, so no blob: worker is needed.
// Cross-origin requests use MapLibre's default 'same-origin' credentials, so no cookies reach the provider.
const PROVIDER = 'https://tiles.openfreemap.org/';
const LOAD_TIMEOUT_MS = 20000;
const CLUSTER_RADIUS_PX = 58;
const CLUSTER_MAX_ZOOM = 15;
const LIST_HINT = ' A lista de lugares continua funcionando.';

const REGIONS: Readonly<Record<string, View>> = Object.freeze({
  sp: { center: [-46.6388, -23.5489], zoom: 12.2, pitch: 32, bearing: -8 },
  osasco: { center: [-46.7917, -23.5329], zoom: 12.8, pitch: 32, bearing: -8 },
  abc: { center: [-46.5550, -23.6700], zoom: 11.6, pitch: 32, bearing: -8 },
  guarulhos: { center: [-46.5333, -23.4628], zoom: 12.2, pitch: 32, bearing: -8 },
});

const MESSAGES = {
  loading: 'Carregando o mapa…',
  ready: 'Mapa pronto. Arraste ou use as setas para mover; + e − para aproximar.',
  lib: 'Os arquivos do mapa não carregaram.' + LIST_HINT,
  webgl: 'Este navegador ou aparelho não ativou o WebGL, necessário para o mapa.' + LIST_HINT,
  contextLost: 'O navegador interrompeu o desenho do mapa (WebGL).' + LIST_HINT,
  offline: 'Sem internet: o mapa precisa de conexão com o OpenFreeMap.' + LIST_HINT,
  network: 'Não foi possível baixar o mapa do OpenFreeMap (rede ou serviço fora do ar).' + LIST_HINT,
  timeout: 'O mapa demorou demais para responder (OpenFreeMap).' + LIST_HINT,
  partial: 'Parte do mapa não carregou. Verifique a internet.' + LIST_HINT,
} as const;
type MessageKey = keyof typeof MESSAGES;
type MapStatus = { kind: 'loading' | 'ready' | 'error'; key: MessageKey };

const LOCALE_PT: Record<string, string> = {
  'AttributionControl.ToggleAttribution': 'Mostrar ou ocultar créditos do mapa',
  'AttributionControl.MapFeedback': 'Sugerir correção no mapa',
  'Map.Title': 'Mapa do Nosso Radar',
  'Marker.Title': 'Lugar no mapa',
  'NavigationControl.ResetBearing': 'Arraste para girar; clique para voltar ao norte',
  'NavigationControl.ZoomIn': 'Aproximar',
  'NavigationControl.ZoomOut': 'Afastar',
};

const ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a> ' +
  'Dados <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© colaboradores do OpenStreetMap</a>';

type IconNode = ['path', string] | ['circle', number, number, number] | ['rect', number, number, number, number, number];
const ico = (...nodes: IconNode[]) => nodes;
const PLACE_TYPES = {
  casa: { label: 'Casa', icon: ico(['path', 'm3 11 9-8 9 8M5 10v11h14V10M10 21v-7h4v7']) },
  restaurante: { label: 'Restaurante', icon: ico(['path', 'M6 3v6a2 2 0 0 0 4 0V3M8 11v10M17 3c-2 2-3 5-3 8h3v10']) },
  cafe: { label: 'Café', icon: ico(['path', 'M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 11h2a2 2 0 0 1 0 4h-2M8 3v3M12 3v3']) },
  bar: { label: 'Bar', icon: ico(['path', 'M5 4h14l-7 8zM12 12v8M8 20h8']) },
  mercado: { label: 'Mercado', icon: ico(['path', 'M3 4h2l2 11h11l2-8H6'], ['circle', 9, 19, 1.5], ['circle', 17, 19, 1.5]) },
  loja: { label: 'Loja', icon: ico(['path', 'M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2']) },
  parque: { label: 'Parque ou passeio ao ar livre', icon: ico(['path', 'M12 3 6 12h4l-3 5h10l-3-5h4zM12 17v4']) },
  cinema: { label: 'Cinema', icon: ico(['rect', 4, 5, 16, 14, 1], ['path', 'M8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4']) },
  teatro: { label: 'Teatro', icon: ico(['path', 'M5 4h14v6a7 7 0 0 1-14 0zM9 9h.01M15 9h.01M9 13a4 4 0 0 0 6 0']) },
  academia: { label: 'Academia', icon: ico(['path', 'M6 7v10M3 10v4M18 7v10M21 10v4M6 12h12']) },
  viagem: { label: 'Viagem', icon: ico(['rect', 4, 8, 16, 12, 2], ['path', 'M9 8V5h6v3M9 12v4M15 12v4']) },
  saude: { label: 'Saúde', icon: ico(['path', 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z']) },
  servico: { label: 'Serviço', icon: ico(['path', 'M15 4a5 5 0 0 0-4 7l-7 7 2 2 7-7a5 5 0 0 0 7-4l-3 1-2-2z']) },
  multiuso: { label: 'Multiuso', icon: ico(['rect', 4, 4, 7, 7, 1], ['rect', 13, 4, 7, 7, 1], ['rect', 4, 13, 7, 7, 1], ['rect', 13, 13, 7, 7, 1]) },
  hospedagem: { label: 'Hospedagem', icon: ico(['path', 'M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6'], ['circle', 7, 11, 2]) },
  museu: { label: 'Museu', icon: ico(['path', 'M3 9l9-5 9 5M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18']) },
  outro: { label: 'Outro lugar', icon: ico(['path', 'M12 21s7-6 7-12A7 7 0 0 0 5 9c0 6 7 12 7 12z'], ['circle', 12, 9, 2.5]) },
} as const;
type PlaceTypeKey = keyof typeof PLACE_TYPES;

interface Pin {
  id: string;
  title: string;
  type: PlaceTypeKey;
  lat: number;
  lng: number;
  initials: string;
  avatarUrl: string | null;
  author: string;
  tone: 'pink' | 'peach';
  selected: boolean;
  events: number;
}

interface PinEntry {
  el: HTMLButtonElement;
  marker: MapLibreMarker;
  key: string;
  added: boolean;
}

interface ClusterEntry {
  el: HTMLButtonElement;
  marker: MapLibreMarker;
  members: Pin[];
}

const nameExpr: ExpressionSpecification = ['coalesce', ['get', 'name:pt'], ['get', 'name']];
const lines: ExpressionSpecification = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
const polys: ExpressionSpecification = ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false];
const width = (stops: number[]): ExpressionSpecification => ['interpolate', ['exponential', 1.6], ['zoom'], ...stops];

function road(id: string, classes: string[], color: string, stops: number[], extra: { 'line-opacity'?: ExpressionSpecification | number; 'line-dasharray'?: number[] } = {}): LayerSpecification {
  return {
    id,
    type: 'line',
    source: 'omt',
    'source-layer': 'transportation',
    filter: ['all', lines, ['match', ['get', 'class'], classes, true, false], ['!=', ['get', 'brunnel'], 'tunnel']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': width(stops), ...extra },
  };
}

function buildStyle(): StyleSpecification {
  return {
    version: 8,
    name: 'Nosso Radar · verde petróleo',
    glyphs: PROVIDER + 'fonts/{fontstack}/{range}.pbf',
    sources: { omt: { type: 'vector', url: PROVIDER + 'planet', attribution: ATTRIBUTION } },
    layers: [
      { id: 'fundo', type: 'background', paint: { 'background-color': '#123a3c' } },
      {
        id: 'bairros', type: 'fill', source: 'omt', 'source-layer': 'landuse',
        filter: ['match', ['get', 'class'], ['residential', 'suburb', 'neighbourhood'], true, false],
        paint: { 'fill-color': '#164446', 'fill-opacity': 0.7 },
      },
      {
        id: 'vegetacao', type: 'fill', source: 'omt', 'source-layer': 'landcover',
        filter: ['match', ['get', 'class'], ['wood', 'grass', 'farmland'], true, false],
        paint: { 'fill-color': '#2f7550', 'fill-opacity': 0.6 },
      },
      { id: 'parques', type: 'fill', source: 'omt', 'source-layer': 'park', filter: polys, paint: { 'fill-color': '#4c9a63', 'fill-opacity': 0.85 } },
      {
        id: 'agua', type: 'fill', source: 'omt', 'source-layer': 'water',
        filter: ['all', polys, ['!=', ['get', 'brunnel'], 'tunnel']],
        paint: { 'fill-color': '#0a2833' },
      },
      { id: 'rios', type: 'line', source: 'omt', 'source-layer': 'waterway', filter: lines, paint: { 'line-color': '#0d3240', 'line-width': width([10, 1, 18, 6]) } },
      {
        id: 'predios', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 14,
        paint: { 'fill-color': '#1d4d4d', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15.5, 0.7] },
      },
      road('ruas-locais', ['minor', 'service'], '#a9c3b8', [12, 0.4, 14, 1.4, 18, 10], {
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.35, 15, 0.8],
      }),
      road('caminhos', ['path', 'track'], '#7fa699', [14, 0.6, 18, 2.5], { 'line-dasharray': [2, 2], 'line-opacity': 0.6 }),
      {
        id: 'trilhos', type: 'line', source: 'omt', 'source-layer': 'transportation',
        filter: ['all', lines, ['match', ['get', 'class'], ['rail', 'transit'], true, false]],
        paint: { 'line-color': '#6f938a', 'line-width': width([11, 0.6, 18, 2.5]), 'line-dasharray': [3, 2] },
      },
      road('avenidas', ['tertiary', 'secondary', 'primary'], '#dfe9df', [8, 0.4, 12, 1.4, 14, 3, 18, 16]),
      road('vias-rapidas', ['trunk', 'motorway'], '#f7edda', [6, 0.6, 12, 2.2, 14, 4.5, 18, 20]),
      {
        id: 'nomes-ruas', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 14,
        filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary'], true, false],
        layout: { 'symbol-placement': 'line', 'text-field': nameExpr, 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-max-angle': 30 },
        paint: { 'text-color': '#e9f1e7', 'text-halo-color': '#123a3c', 'text-halo-width': 1.4 },
      },
      {
        id: 'nomes-bairros', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 12,
        filter: [
          'any',
          ['==', ['get', 'class'], 'suburb'],
          ['all', ['>=', ['zoom'], 14.5], ['match', ['get', 'class'], ['neighbourhood', 'quarter'], true, false]],
        ],
        layout: {
          'text-field': nameExpr, 'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 11, 16, 14],
          'text-transform': 'uppercase', 'text-letter-spacing': 0.08, 'text-max-width': 8, 'text-padding': 18,
        },
        paint: { 'text-color': '#cfe0d4', 'text-halo-color': '#123a3c', 'text-halo-width': 1.5 },
      },
      {
        id: 'nomes-cidades', type: 'symbol', source: 'omt', 'source-layer': 'place', maxzoom: 13,
        filter: ['match', ['get', 'class'], ['city', 'town'], true, false],
        layout: {
          'text-field': nameExpr, 'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 6, 12, 12, 17], 'text-max-width': 8,
        },
        paint: { 'text-color': '#fff1dc', 'text-halo-color': '#123a3c', 'text-halo-width': 1.8 },
      },
    ],
  };
}

let libPromise: Promise<MapLib> | null = null;

function loadLibrary(): Promise<MapLib> {
  if (!libPromise) {
    libPromise = Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl-csp-worker.js?url')])
      .then(([lib, worker]) => {
        lib.setWorkerUrl(worker.default);
        return lib;
      })
      .catch((err: unknown) => {
        libPromise = null;
        throw err;
      });
  }
  return libPromise;
}

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

function validCoord(lat: unknown, lng: unknown): lat is number {
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 85 && Math.abs(lng) <= 180;
}

function normalizeType(t: unknown): PlaceTypeKey {
  return typeof t === 'string' && Object.prototype.hasOwnProperty.call(PLACE_TYPES, t) ? (t as PlaceTypeKey) : 'outro';
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = (words.length > 1 ? [words[0], words[words.length - 1]] : words).map((w) => Array.from(w)[0] ?? '');
  return letters.join('').toLocaleUpperCase('pt-BR') || '?';
}

function isNetworkError(err: unknown): boolean {
  if (!err) return true;
  const e = err as { message?: unknown; status?: unknown; name?: unknown };
  return e.status != null || e.name === 'TypeError' || /fetch|network|load|AJAXError|Failed/i.test(String(e.message ?? err));
}

function regionView(region: string | undefined): View {
  return (region && Object.prototype.hasOwnProperty.call(REGIONS, region) ? REGIONS[region] : REGIONS.sp);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function buildIcon(type: PlaceTypeKey): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const attrs: Record<string, string> = {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', focusable: 'false', 'aria-hidden': 'true',
  };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  for (const node of PLACE_TYPES[type].icon) {
    const el = document.createElementNS(SVG_NS, node[0]);
    if (node[0] === 'path') el.setAttribute('d', node[1]);
    else if (node[0] === 'circle') {
      el.setAttribute('cx', String(node[1]));
      el.setAttribute('cy', String(node[2]));
      el.setAttribute('r', String(node[3]));
    } else {
      el.setAttribute('x', String(node[1]));
      el.setAttribute('y', String(node[2]));
      el.setAttribute('width', String(node[3]));
      el.setAttribute('height', String(node[4]));
      el.setAttribute('rx', String(node[5]));
    }
    svg.appendChild(el);
  }
  return svg;
}

function fillPin(el: HTMLButtonElement, p: Pin): void {
  el.replaceChildren();
  const portrait = document.createElement('span');
  portrait.className = `radar-portrait radar-portrait-${p.tone}`;
  portrait.setAttribute('aria-hidden', 'true');
  portrait.textContent = p.initials;
  if (p.avatarUrl?.startsWith('blob:')) {
    const img = document.createElement('img');
    img.alt = '';
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
    img.addEventListener('error', () => { portrait.textContent = p.initials; }, { once: true });
    img.src = p.avatarUrl;
    portrait.replaceChildren(img);
  }
  const badge = document.createElement('span');
  badge.className = p.type === 'casa' ? 'radar-home-badge' : 'radar-type-badge';
  badge.dataset.type = p.type;
  badge.setAttribute('aria-hidden', 'true');
  badge.appendChild(buildIcon(p.type));
  el.append(portrait, badge);
  if (p.events > 0) {
    const count = document.createElement('span');
    count.className = 'radar-event-count';
    count.setAttribute('aria-hidden', 'true');
    count.textContent = p.events > 9 ? '9+' : String(p.events);
    el.append(count);
  }
  el.dataset.placeType = p.type;
  const events = p.events > 0 ? `, ${p.events} ${p.events === 1 ? 'evento ativo' : 'eventos ativos'}` : '';
  el.setAttribute('aria-label', `Abrir lugar: ${p.title}, tipo ${PLACE_TYPES[p.type].label}${p.author ? `, adicionado por ${p.author}` : ''}${events}`);
  el.setAttribute('aria-pressed', String(p.selected));
  el.classList.toggle('selected', p.selected);
  el.style.zIndex = p.selected ? '3' : '';
}

export function RadarMap({ places, profiles, avatarUrl, selectedId, onSelect, onPick, picking, onBounds, region, eventCounts }: RadarMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const libRef = useRef<MapLib | null>(null);
  const pinsRef = useRef<Pin[]>([]);
  const pinEntries = useRef(new Map<string, PinEntry>());
  const clusterEntries = useRef(new Map<string, ClusterEntry>());
  const focusAfterMove = useRef<string | null>(null);
  const focusedId = useRef<string | null>(null);
  const savedView = useRef<View | null>(null);
  const appliedRegion = useRef<string | undefined>(region);
  const regionRef = useRef(region);
  const pickingRef = useRef(picking);
  const callbacks = useRef({ onSelect, onPick, onBounds });
  const renderMarkersRef = useRef<() => void>(() => undefined);

  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<MapStatus>({ kind: 'loading', key: 'loading' });
  const [styleReady, setStyleReady] = useState(false);

  useEffect(() => {
    callbacks.current = { onSelect, onPick, onBounds };
    regionRef.current = region;
  });

  const pins = useMemo<Pin[]>(() => {
    const byAuthor = new Map<string, { name: string; tone: 'pink' | 'peach' }>();
    profiles.forEach((pr, i) => {
      if (pr && typeof pr.user_id === 'string') {
        byAuthor.set(pr.user_id, { name: typeof pr.display_name === 'string' ? pr.display_name : '', tone: i % 2 === 0 ? 'pink' : 'peach' });
      }
    });
    const out: Pin[] = [];
    const seen = new Set<string>();
    for (const p of Array.isArray(places) ? places : []) {
      if (!p || typeof p.id !== 'string' || p.id === '' || seen.has(p.id) || !validCoord(p.lat, p.lng)) continue;
      seen.add(p.id);
      const author = byAuthor.get(p.author_id);
      out.push({
        id: p.id,
        title: (typeof p.title === 'string' && p.title.trim()) || 'Lugar sem nome',
        type: normalizeType(p.type),
        lat: p.lat as number,
        lng: p.lng as number,
        initials: initials(author?.name ?? ''),
        avatarUrl: avatarUrl?.(p.author_id) ?? null,
        author: author?.name ?? '',
        tone: author?.tone ?? 'pink',
        selected: p.id === selectedId,
        events: Math.max(0, Math.floor(Number(eventCounts?.[p.id]) || 0)),
      });
    }
    return out;
  }, [places, profiles, selectedId, avatarUrl, eventCounts]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let map: MapLibreMap | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let partialTimer: ReturnType<typeof setTimeout> | undefined;
    let resizeFrame = 0;
    let resizeObserver: ResizeObserver | null = null;
    let failed = false;
    let current: MapStatus['kind'] = 'loading';
    const pinMap = pinEntries.current;
    const clusterMap = clusterEntries.current;

    const set = (kind: MapStatus['kind'], key: MessageKey) => {
      if (disposed) return;
      current = kind;
      setStatus({ kind, key });
    };
    const fail = (key: MessageKey) => {
      if (disposed || failed) return;
      failed = key !== 'partial';
      clearTimeout(timer);
      set('error', key);
    };
    const onContextLost = () => fail('contextLost');

    const emitBounds = () => {
      const cb = callbacks.current.onBounds;
      if (!map || !cb) return;
      const b = map.getBounds();
      const out = { west: round6(b.getWest()), east: round6(b.getEast()), south: round6(b.getSouth()), north: round6(b.getNorth()) };
      if (Object.values(out).every(Number.isFinite)) cb(out);
    };
    const saveView = () => {
      if (!map) return;
      const c = map.getCenter();
      savedView.current = { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    };

    setStatus({ kind: 'loading', key: 'loading' });
    setStyleReady(false);

    loadLibrary().then(
      (lib) => {
        if (disposed) return;
        libRef.current = lib;
        if (!hasWebGL()) return fail('webgl');
        if (navigator.onLine === false) return fail('offline');
        const view = savedView.current ?? regionView(regionRef.current);
        appliedRegion.current = regionRef.current;
        try {
          map = new lib.Map({
            container,
            style: buildStyle(),
            center: view.center,
            zoom: view.zoom,
            pitch: view.pitch,
            bearing: view.bearing,
            minZoom: 3,
            maxZoom: 18.5,
            maxPitch: 50,
            attributionControl: false,
            locale: LOCALE_PT,
          });
        } catch (err) {
          console.error(err);
          return fail(/webgl/i.test(String((err as Error | null)?.message)) ? 'webgl' : 'network');
        }
        const m = map;
        mapRef.current = m;
        m.addControl(new lib.NavigationControl({ visualizePitch: true }), 'top-right');
        m.addControl(new lib.AttributionControl({ compact: false }), 'bottom-right');
        m.getCanvas().style.cursor = pickingRef.current ? 'crosshair' : '';

        timer = setTimeout(() => {
          if (current === 'loading') fail(navigator.onLine === false ? 'offline' : 'timeout');
        }, LOAD_TIMEOUT_MS);

        m.on('error', (e) => {
          if (disposed) return;
          const err = (e as { error?: unknown }).error;
          console.warn('[RadarMap]', err ?? e);
          if (!isNetworkError(err)) return;
          if (current === 'ready') {
            clearTimeout(partialTimer);
            partialTimer = setTimeout(() => current === 'ready' && fail('partial'), 1500);
          } else if (!failed) {
            fail(navigator.onLine === false ? 'offline' : 'network');
          }
        });
        m.on('load', () => {
          if (disposed) return;
          setStyleReady(true);
          emitBounds();
        });
        // 'load' only guarantees the style; "ready" requires the vector tiles to be drawn.
        m.on('idle', () => {
          if (disposed || failed || !m.isStyleLoaded()) return;
          clearTimeout(partialTimer);
          if (current !== 'ready' && m.areTilesLoaded()) {
            clearTimeout(timer);
            set('ready', 'ready');
          }
        });
        m.on('moveend', () => {
          if (disposed) return;
          saveView();
          renderMarkersRef.current();
          emitBounds();
        });
        m.on('click', (e: MapMouseEvent) => {
          if (disposed || !pickingRef.current) return;
          const target = e.originalEvent?.target;
          if (target instanceof Element && target.closest('.radar-marker, .radar-cluster')) return;
          const ll = e.lngLat.wrap();
          const lat = round6(ll.lat);
          const lng = round6(ll.lng);
          if (validCoord(lat, lng)) callbacks.current.onPick?.(lat, lng);
        });
        m.getCanvas().addEventListener('webglcontextlost', onContextLost);

        if (typeof ResizeObserver === 'function') {
          resizeObserver = new ResizeObserver(() => {
            cancelAnimationFrame(resizeFrame);
            resizeFrame = requestAnimationFrame(() => !disposed && m.resize());
          });
          resizeObserver.observe(container);
        }
      },
      (err: unknown) => {
        console.error(err);
        fail('lib');
      },
    );

    return () => {
      saveView();
      disposed = true;
      clearTimeout(timer);
      clearTimeout(partialTimer);
      cancelAnimationFrame(resizeFrame);
      resizeObserver?.disconnect();
      pinMap.forEach((e) => e.marker.remove());
      pinMap.clear();
      clusterMap.forEach((c) => c.marker.remove());
      clusterMap.clear();
      if (map) {
        map.getCanvas().removeEventListener('webglcontextlost', onContextLost);
        // remove() also aborts in-flight tile, TileJSON and glyph requests.
        map.remove();
      }
      if (mapRef.current === map) mapRef.current = null;
      focusedId.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    pinsRef.current = pins;

    const zoomToMembers = (members: Pin[], keepFocus: boolean) => {
      const map = mapRef.current;
      const lib = libRef.current;
      if (!map || !lib) return;
      const bounds = new lib.LngLatBounds();
      members.forEach((p) => bounds.extend([p.lng, p.lat]));
      const minZoom = Math.min(map.getZoom() + 2, CLUSTER_MAX_ZOOM + 1);
      const cam = map.cameraForBounds(bounds, { padding: 90, maxZoom: 17 });
      const zoom = Math.max(cam && Number.isFinite(cam.zoom) ? (cam.zoom as number) : minZoom, minZoom);
      focusAfterMove.current = keepFocus ? members[0].id : null;
      map.easeTo({ center: cam?.center ?? bounds.getCenter(), zoom, duration: reducedMotion() ? 0 : 600 });
    };

    const computeGroups = (map: MapLibreMap, list: Pin[]): Pin[][] => {
      if (map.getZoom() >= CLUSTER_MAX_ZOOM) return list.map((p) => [p]);
      const pts = list.map((p) => ({ p, xy: map.project([p.lng, p.lat]) }));
      const used = new Set<number>();
      const groups: Pin[][] = [];
      pts.forEach((a, i) => {
        if (used.has(i)) return;
        used.add(i);
        const g = [a.p];
        if (!a.p.selected) {
          pts.forEach((b, j) => {
            if (used.has(j) || b.p.selected) return;
            if (Math.hypot(a.xy.x - b.xy.x, a.xy.y - b.xy.y) <= CLUSTER_RADIUS_PX) {
              used.add(j);
              g.push(b.p);
            }
          });
        }
        groups.push(g);
      });
      return groups;
    };

    renderMarkersRef.current = () => {
      const map = mapRef.current;
      const lib = libRef.current;
      if (!map || !lib || !map.isStyleLoaded()) return;
      const list = pinsRef.current;
      const visible = new Set<string>();
      const clusterKeys = new Set<string>();

      for (const g of computeGroups(map, list)) {
        if (g.length === 1) {
          const p = g[0];
          visible.add(p.id);
          let entry = pinEntries.current.get(p.id);
          if (!entry) {
            const el = document.createElement('button');
            el.type = 'button';
            el.className = 'radar-marker';
            el.addEventListener('click', (e) => {
              e.stopPropagation();
              callbacks.current.onSelect(p.id);
            });
            entry = { el, marker: new lib.Marker({ element: el, anchor: 'bottom' }), key: '', added: false };
            pinEntries.current.set(p.id, entry);
          }
          const key = [p.title, p.author, p.initials, p.tone, p.selected, p.type, p.avatarUrl, p.events].join('\u0000');
          if (entry.key !== key) {
            fillPin(entry.el, p);
            entry.key = key;
          }
          entry.marker.setLngLat([p.lng, p.lat]);
          if (!entry.added) {
            entry.marker.addTo(map);
            entry.added = true;
          }
          continue;
        }
        const key = g.map((p) => p.id).sort().join('|');
        clusterKeys.add(key);
        const lng = g.reduce((s, p) => s + p.lng, 0) / g.length;
        const lat = g.reduce((s, p) => s + p.lat, 0) / g.length;
        let c = clusterEntries.current.get(key);
        if (!c) {
          const el = document.createElement('button');
          el.type = 'button';
          el.className = 'radar-cluster';
          el.textContent = String(g.length);
          el.setAttribute('aria-label', `${g.length} lugares próximos agrupados. Aproximar para ver cada um`);
          el.title = `${g.length} lugares próximos`;
          el.style.zIndex = '2';
          const created: ClusterEntry = { el, marker: new lib.Marker({ element: el, anchor: 'center' }), members: g };
          el.addEventListener('click', (e) => {
            e.stopPropagation();
            zoomToMembers(created.members, el === document.activeElement || e.detail === 0);
          });
          created.marker.setLngLat([lng, lat]).addTo(map);
          clusterEntries.current.set(key, created);
          c = created;
        } else {
          c.members = g;
          c.marker.setLngLat([lng, lat]);
        }
      }

      const active = document.activeElement;
      let lostFocus = false;
      const ids = new Set(list.map((p) => p.id));
      pinEntries.current.forEach((entry, id) => {
        if (visible.has(id)) return;
        if (entry.el === active) lostFocus = true;
        if (entry.added) entry.marker.remove();
        entry.added = false;
        if (!ids.has(id)) pinEntries.current.delete(id);
      });
      clusterEntries.current.forEach((c, key) => {
        if (clusterKeys.has(key)) return;
        if (c.el === active) lostFocus = true;
        c.marker.remove();
        clusterEntries.current.delete(key);
      });

      const target = focusAfterMove.current ? pinEntries.current.get(focusAfterMove.current) : undefined;
      if (target?.added) {
        target.el.focus({ preventScroll: true });
        focusAfterMove.current = null;
      } else if (lostFocus) {
        map.getCanvas().focus({ preventScroll: true });
      }
    };

    if (styleReady) renderMarkersRef.current();
  }, [pins, styleReady]);

  useEffect(() => {
    pickingRef.current = picking;
    const map = mapRef.current;
    if (map) map.getCanvas().style.cursor = picking ? 'crosshair' : '';
  }, [picking, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || appliedRegion.current === region) return;
    appliedRegion.current = region;
    focusedId.current = selectedId;
    map.easeTo({ ...regionView(region), duration: reducedMotion() ? 0 : 800 });
  }, [region, styleReady, selectedId]);

  useEffect(() => {
    if (!selectedId) {
      focusedId.current = null;
      return;
    }
    const map = mapRef.current;
    if (!map || !styleReady || focusedId.current === selectedId) return;
    const p = pins.find((x) => x.id === selectedId);
    if (!p) return;
    focusedId.current = selectedId;
    const target = { center: [p.lng, p.lat] as [number, number], zoom: Math.max(map.getZoom(), 15) };
    if (reducedMotion()) map.jumpTo(target);
    else map.flyTo({ ...target, duration: 900, essential: false });
  }, [selectedId, pins, styleReady]);

  const pickCenter = () => {
    const map = mapRef.current;
    if (!map) return;
    const c = map.getCenter().wrap();
    const lat = round6(c.lat);
    const lng = round6(c.lng);
    if (validCoord(lat, lng)) callbacks.current.onPick?.(lat, lng);
  };

  const message = MESSAGES[status.key];
  return (
    <div className={`radar-map${picking ? ' radar-map-picking' : ''}`} data-radar-state={status.kind}>
      <div ref={containerRef} className="radar-map-canvas" />
      <div className="radar-map-status" role={status.kind === 'error' ? 'alert' : 'status'} aria-live="polite" data-state={status.kind} hidden={status.kind === 'ready'}>
        <span>{message}</span>
        {status.kind === 'error' && (
          <button type="button" className="radar-map-retry" onClick={() => setAttempt((n) => n + 1)}>
            Tentar novamente
          </button>
        )}
      </div>
      <span className="radar-map-sr" aria-live="polite">{status.kind === 'ready' ? message : ''}</span>
      {picking && status.kind === 'ready' && onPick && (
        <div className="radar-map-pick-hint">
          <span>Toque ou clique no mapa para escolher o ponto.</span>
          <button type="button" onClick={pickCenter}>Usar o centro do mapa</button>
        </div>
      )}
    </div>
  );
}

export default RadarMap;
