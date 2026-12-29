import {describe, it, expect} from 'vitest';
import {buildBackup, detectBackupKind, validateLegacyPayload, legacyPreview, parseImportResult, backupFileName} from '../src/lib/backup';
import type {Snapshot, Profile, Place} from '../src/lib/types';

const G = '00000000-0000-4000-8000-000000000001';
const ME = '00000000-0000-4000-8000-00000000000a';
const PARTNER = '00000000-0000-4000-8000-00000000000b';
const STRANGER = '00000000-0000-4000-8000-00000000000c';
const v = {group_id: G, version: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z'};
const profiles: Profile[] = [
  {user_id: ME, group_id: G, display_name: 'Eu', avatar_path: `${G}/${ME}/avatar.webp`, updated_at: v.updated_at},
  {user_id: PARTNER, group_id: G, display_name: 'Par', avatar_path: `${G}/${PARTNER}/avatar.webp`, updated_at: v.updated_at},
];
const gift = (id: string, owner_id: string, extra: Record<string, unknown> = {}) => ({...v, id, owner_id, recipient: 'R', idea: `ideia-${id}`, occasion: '', url: '', note: '', ...extra});

function snapshot(): Snapshot {
  return {
    group: {id: G, name: 'Casal', invite_secret: 'x'} as never,
    profiles: profiles.map((p) => ({...p, email: 'eu@example.com', access_token: 'eyJsecret', signed_url: 'https://x.supabase.co/storage/v1/object/sign/a?token=t'})) as never,
    places: [{...v, id: 'p1', author_id: PARTNER, legacy_id: 10, title: 'Lugar', type: 'casa', description: '', categories: [], cuisine: '', vegan: 'unknown', address: '', lat: null, lng: null, cost: null, cost_kind: 'person', service_key: 'sb_secret_x'} as never],
    events: [], interests: [], seen: [], items: [], comments: [], dates: [],
    gifts: [
      gift('g-mine', ME, {signed_url: 'https://evil', token: 'eyJabc'}) as never,
      gift('g-partner', PARTNER) as never,
      gift('g-sneaky', PARTNER, {owner_id: PARTNER, ownerId: ME, owner: ME}) as never,
      gift('g-stranger', STRANGER) as never,
    ],
  };
}

describe('export de backup', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  it('gera envelope schema 2 do dono', () => {
    const b = buildBackup(snapshot(), ME, now);
    expect(b).toMatchObject({app: 'nosso-radar', schema: 2, exportedAt: '2026-12-28T12:00:00.000Z', ownerId: ME});
    expect(Object.keys(b.data).sort()).toEqual(['comments', 'dates', 'events', 'gifts', 'group', 'interests', 'items', 'places', 'profiles', 'seen']);
    expect(backupFileName(now)).toBe('nosso-radar-backup-2026-12-28.json');
  });
  it('inclui só presentes do próprio usuário, mesmo com campos maliciosos', () => {
    const b = buildBackup(snapshot(), ME, now);
    expect(b.data.gifts.map((g) => g.id)).toEqual(['g-mine']);
    const text = JSON.stringify(b);
    for (const leaked of ['g-partner', 'g-sneaky', 'g-stranger', 'ideia-g-partner']) expect(text).not.toContain(leaked);
  });
  it('o parceiro não recebe meus presentes', () => {
    const b = buildBackup(snapshot(), PARTNER, now);
    expect(b.data.gifts.map((g) => g.id).sort()).toEqual(['g-partner', 'g-sneaky']);
    expect(JSON.stringify(b)).not.toContain('ideia-g-mine');
  });
  it('remove tokens, e-mail, chaves, avatar e URLs assinadas', () => {
    const text = JSON.stringify(buildBackup(snapshot(), ME, now));
    for (const s of ['eyJ', 'eu@example.com', 'sb_secret', 'avatar', '/sign/', 'evil', 'invite_secret', 'access_token', 'service_key']) expect(text).not.toContain(s);
    expect(buildBackup(snapshot(), ME, now).data.profiles).toEqual([{user_id: ME, display_name: 'Eu'}, {user_id: PARTNER, display_name: 'Par'}]);
  });
  it('preserva a seleção e autoria no backup', () => {
    const s = snapshot();
    s.items = [{...v, id: 'reminder', author_id: PARTNER, event_id: null, trip_event_id: 'trip', legacy_id: null, name: 'Aveia', qty: '2', note: '', category: 'mercado', bought: false}];
    expect(buildBackup(s, ME, now).data.items).toEqual(s.items);
    expect(buildBackup(s, ME, now).data.gifts.map((g) => g.id)).toEqual(['g-mine']);
  });
  it('não altera o snapshot', () => {
    const s = snapshot();
    const before = JSON.stringify(s);
    const b = buildBackup(s, ME, now);
    (b.data.places[0] as {title: string}).title = 'mudou';
    expect(JSON.stringify(s)).toBe(before);
  });
  it('recusa sem usuário', () => expect(() => buildBackup(snapshot(), '', now)).toThrow());
});

describe('detecção do arquivo importado', () => {
  it('backup antigo só de lugares', () => expect(detectBackupKind(JSON.stringify({places: [], plans: [], items: [], profiles: {}, nextId: 1})).kind).toBe('legacy'));
  it('rejeita antigo com eventos ou itens sem perda', () => {
    const k = detectBackupKind(JSON.stringify({places: [], plans: [{id: 1}], items: [{id: 2}]}));
    expect(k.kind).toBe('legacy-unsupported');
    expect(k.kind === 'legacy-unsupported' && k.reason).toMatch(/1 evento.*1 item.*Nada foi enviado/);
  });
  it('schema 2 é marcado como não suportado', () => expect(detectBackupKind(JSON.stringify({app: 'nosso-radar', schema: 2, data: {}})).kind).toBe('schema2'));
  it.each(['não json', '[]', 'null', '{"foo":1}', '{"app":"nosso-radar","schema":3}'])('inválido: %s', (t) => expect(detectBackupKind(t).kind).toBe('invalid'));
  it('limite de tamanho 8 MB', () => {
    const k = detectBackupKind(JSON.stringify({places: [], plans: [], items: [], pad: 'x'.repeat(8 * 1024 * 1024)}));
    expect(k.kind === 'invalid' && k.reason).toMatch(/8 MB/);
  });
});

const rec = (over: Record<string, unknown> = {}) => ({legacy_id: 12, author_id: PARTNER, title: 'Casa', type: 'casa', description: '', categories: ['a'], cuisine: '', vegan: 'unknown', address: '', lat: -23.5, lng: -46.7, cost: null, cost_kind: 'person', ...over});

describe('revalidação do payload legado', () => {
  it('reconstrói por whitelist', () => {
    const [r] = validateLegacyPayload([rec({id: 'x', group_id: 'outro', version: 9, owner_id: ME})], profiles, G);
    expect(r).toEqual(rec());
  });
  it('aceita envelope {places}', () => expect(validateLegacyPayload({places: [rec()]}, profiles, G)).toHaveLength(1));
  it.each([
    ['autor de fora', {author_id: STRANGER}], ['id antigo inválido', {legacy_id: 0}], ['id fracionado', {legacy_id: 1.5}],
    ['título vazio', {title: ' '}], ['vegano inválido', {vegan: 'talvez'}], ['custo negativo', {cost: -1}],
    ['custo tipo', {cost_kind: 'individual'}], ['coordenada parcial', {lng: null}], ['latitude', {lat: 91}],
    ['categorias', {categories: [1]}], ['descrição', {description: null}],
  ])('rejeita %s', (_n, over) => expect(() => validateLegacyPayload([rec(over)], profiles, G)).toThrow());
  it('rejeita IDs repetidos e lista vazia', () => {
    expect(() => validateLegacyPayload([rec(), rec()], profiles, G)).toThrow(/repetido/);
    expect(() => validateLegacyPayload([], profiles, G)).toThrow();
    expect(() => validateLegacyPayload('x', profiles, G)).toThrow();
  });
  it('perfil de outro grupo não vale como autor', () => {
    const other = [{...profiles[1], group_id: 'outro'}];
    expect(() => validateLegacyPayload([rec()], other, G)).toThrow(/autor/);
  });
});

describe('prévia e resultado', () => {
  it('separa existentes por legacy_id e conta autoria', () => {
    const recs = validateLegacyPayload([rec({legacy_id: 10}), rec({legacy_id: 12}), rec({legacy_id: 13, author_id: ME})], profiles, G);
    const p = legacyPreview(recs, snapshot().places as Place[], profiles);
    expect(p.existing.map((r) => r.legacy_id)).toEqual([10]);
    expect(p.toImport.map((r) => r.legacy_id)).toEqual([12, 13]);
    expect(p.all.map((r) => r.legacy_id)).toEqual([10, 12, 13]);
    expect(p.byAuthor).toEqual([{name: 'Par', count: 2}, {name: 'Eu', count: 1}]);
  });
  it('exige contagens do servidor', () => {
    expect(parseImportResult({imported: 2, skipped: 1})).toEqual({imported: 2, skipped: 1});
    expect(parseImportResult([{imported: 0, skipped: 4}])).toEqual({imported: 0, skipped: 4});
    expect(() => parseImportResult(null)).toThrow();
    expect(() => parseImportResult({imported: '2', skipped: 0})).toThrow();
  });
});

describe('integração com o leitor legado (dados sintéticos)', async () => {
  const {inspectLegacyBackup} = await import('../src/lib/legacy');
  const named: Profile[] = [{...profiles[0], display_name: 'André'}, {...profiles[1], display_name: 'Laura'}];
  const legacy = {places: [
    {id: 1, title: 'A', type: 'casa', description: '', categories: [], cost: null, costKind: 'person', address: '', lat: null, lng: null, author: 'André', seenBy: ['Laura']},
    {id: 2, title: 'B', type: 'restaurante', description: 'x', categories: ['Arabe'], cost: 50, costKind: 'person', address: '', lat: 1, lng: 2, author: 'Laura', seenBy: []},
  ], plans: [], items: [], profiles: {André: {image: 'data:image/png;base64,AAAA'}}, nextId: 3};
  it('saída do leitor passa na revalidação e mantém autoria/IDs', () => {
    const text = JSON.stringify(legacy);
    expect(detectBackupKind(text).kind).toBe('legacy');
    const ins = inspectLegacyBackup(text, named, G);
    const recs = validateLegacyPayload(ins.rows, named, G);
    expect(recs.map((r) => [r.legacy_id, r.author_id])).toEqual([[1, ME], [2, PARTNER]]);
    expect(ins.warnings.join(' ')).toMatch(/foto/);
    expect(ins.warnings.join(' ')).toMatch(/vimos/);
    expect(JSON.stringify(recs)).not.toContain('base64');
  });
  it('envelope schema 1 é tratado como legado', () => expect(detectBackupKind(JSON.stringify({app: 'nosso-radar', schema: 1, data: legacy})).kind).toBe('legacy'));
  it('envelope schema 1 com eventos é rejeitado', () => expect(detectBackupKind(JSON.stringify({app: 'nosso-radar', schema: 1, data: {...legacy, plans: [{}]}})).kind).toBe('legacy-unsupported'));
  it('outro app é inválido', () => expect(detectBackupKind(JSON.stringify({app: 'outro', places: []})).kind).toBe('invalid'));
});
