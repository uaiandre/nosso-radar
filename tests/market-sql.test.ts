// SQL/RLS da migração 20261229120000 em PGlite com Supabase SIMULADO. Somente dados sintéticos.
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDb, readMigration } from './helpers/sql-db';

const NEW = '20261229120000_ux_market_trips.sql';
const U = {
  a1: '00000000-0000-4000-8000-0000000000a1',
  a2: '00000000-0000-4000-8000-0000000000a2',
  b1: '00000000-0000-4000-8000-0000000000b1',
  b2: '00000000-0000-4000-8000-0000000000b2',
};
const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OLD_TYPES = ['casa', 'restaurante', 'cafe', 'bar', 'mercado', 'loja', 'parque', 'cinema', 'teatro', 'academia', 'museu', 'saude', 'servico', 'outro'];

let db: PGlite;
let as: ReturnType<typeof asUser>['as'];
let rows: ReturnType<typeof asUser>['rows'];
let errCode: ReturnType<typeof asUser>['errCode'];
let GA: string;
let before: { places: any[]; items: any[]; events: any[] };

const LEGACY_LIST = id(100);
const LEGACY_ITEM = id(101);
const OLD_REMINDER = id(102);
const GIFT = id(103);

async function event(who: string, n: number, over: Record<string, unknown> = {}) {
  const v = { kind: 'mercado', has_list: true, archived: false, status: 'Ideia', ...over };
  await as(who, `insert into public.events (id,title,kind,has_list,archived,status) values ($1,'Ida sintética',$2,$3,$4,$5)`,
    [id(n), v.kind, v.has_list, v.archived, v.status]);
  return id(n);
}
async function reminder(who: string, n: number, over: Record<string, unknown> = {}) {
  const v = { category: 'mercado', event_id: null, trip_event_id: null, ...over };
  await as(who, `insert into public.shopping_items (id,name,qty,category,event_id,trip_event_id) values ($1,'Lembrete sintético','2',$2,$3,$4)`,
    [id(n), v.category, v.event_id, v.trip_event_id]);
  return id(n);
}
const item = async (n: string) => (await rows('service', `select * from public.shopping_items where id=$1`, [n]))[0];

beforeAll(async () => {
  db = await createDb((f) => f < NEW);
  ({ as, rows, errCode } = asUser(db, U));
  await db.query(`insert into auth.users (id) select unnest($1::uuid[])`, [Object.values(U)]);
  GA = (await db.query<{ g: string }>(`select private.admin_provision_couple('Grupo A', $1, 'A1', $2, 'A2') as g`, [U.a1, U.a2])).rows[0].g;
  await db.query(`select private.admin_provision_couple('Grupo B', $1, 'B1', $2, 'B2')`, [U.b1, U.b2]);

  // Banco populado ANTES da nova migração, como produção.
  for (const [i, t] of OLD_TYPES.entries()) await as('a1', `insert into public.places (id,title,type,categories) values ($1,$2,$3,'{Comer,Day use}')`, [id(i + 1), `Lugar ${t}`, t]);
  await as('a1', `insert into public.events (id,title,kind,has_list) values ($1,'Lista antiga','mercado',true)`, [LEGACY_LIST]);
  await as('a1', `insert into public.shopping_items (id,name,category,event_id) values ($1,'Item da lista antiga','mercado',$2)`, [LEGACY_ITEM, LEGACY_LIST]);
  await as('a2', `insert into public.shopping_items (id,name,category) values ($1,'Lembrete antigo','mercado')`, [OLD_REMINDER]);
  await as('a1', `insert into public.gifts (id,recipient,idea) values ($1,'Destinatário sintético','Ideia sintética')`, [GIFT]);
  const snap = async (t: string) => (await db.query(`select * from public.${t} order by id`)).rows;
  before = { places: await snap('places'), items: await snap('shopping_items'), events: await snap('events') };

  await db.exec(readMigration(NEW));
});

describe('migração aditiva sobre banco populado', () => {
  it('não altera registros existentes (sem update em massa)', async () => {
    expect((await db.query(`select * from public.places order by id`)).rows).toEqual(before.places);
    expect((await db.query(`select * from public.events order by id`)).rows).toEqual(before.events);
    const items = (await db.query<any>(`select * from public.shopping_items order by id`)).rows;
    expect(items.map(({ trip_event_id, ...r }) => r)).toEqual(before.items);
    expect(items.every((r) => r.trip_event_id === null)).toBe(true);
  });

  it('mantém todos os tipos antigos e aceita multiuso/hospedagem', async () => {
    for (const t of [...OLD_TYPES, 'multiuso', 'hospedagem']) {
      expect(await errCode('a2', `insert into public.places (title,type) values ('Novo',$1)`, [t]), t).toBeNull();
    }
    expect(await errCode('a2', `insert into public.places (title,type) values ('x','shopping')`)).toBe('23514');
    expect(await rows('service', `select 1 from pg_constraint where conname='places_type_check'`)).toHaveLength(1);
  });

  it('trocar restaurante por multiuso e hospedagem preserva metadados sem afrouxar dominios', async () => {
    const p = id(75);
    await as('a1', "insert into public.places (id,title,type,cuisine,vegan,cost,cost_kind) values ($1,'Lugar com dados','restaurante','italiana','yes',88.50,'total')", [p]);
    const beforeMeta = (await rows('service', 'select author_id,legacy_id,cuisine,vegan,cost,cost_kind from public.places where id=$1', [p]))[0];
    for (const type of ['multiuso','hospedagem','restaurante']) {
      expect(await errCode('a1', 'update public.places set type=$2 where id=$1', [p,type]), type).toBeNull();
      const after = (await rows('service', 'select type,author_id,legacy_id,cuisine,vegan,cost,cost_kind from public.places where id=$1', [p]))[0];
      expect(after).toEqual({type,...beforeMeta});
    }
    expect(await errCode('a1', "update public.places set vegan='invalid' where id=$1", [p])).toBe('23514');
    expect(await errCode('a1', "update public.places set cuisine='invalid' where id=$1", [p])).toBe('23514');
    expect(await errCode('a1', "update public.places set cost=-1 where id=$1", [p])).toBe('23514');
  });

  it('não toca em gifts: continua privada e fora do realtime', async () => {
    expect(await rows('a2', `select * from public.gifts`)).toHaveLength(0);
    expect(await rows('b1', `select * from public.gifts`)).toHaveLength(0);
    expect(await rows('a1', `select id from public.gifts`)).toEqual([{ id: GIFT }]);
    expect((await as('a2', `update public.gifts set idea='x' where id=$1`, [GIFT])).affectedRows).toBe(0);
    expect((await as('a2', `delete from public.gifts where id=$1`, [GIFT])).affectedRows).toBe(0);
    const pub = (await rows('service', `select tablename from pg_publication_tables where pubname='supabase_realtime'`)).map((r) => r.tablename);
    expect(pub).not.toContain('gifts');
    expect(pub).toContain('shopping_items');
    const pol = await rows('service', `select policyname from pg_policies where tablename='gifts' order by 1`);
    expect(pol.map((r) => r.policyname)).toEqual(['gifts_delete_own', 'gifts_insert_own', 'gifts_select_own', 'gifts_update_own']);
  });

  it('nova coluna herda o grant de tabela de authenticated e anon segue sem acesso', async () => {
    expect(await errCode('a1', `select trip_event_id from public.shopping_items`)).toBeNull();
    const anon = await rows('service', `select count(*)::int c from information_schema.role_table_grants where grantee='anon' and table_schema='public'`);
    expect(anon[0].c).toBe(0);
  });
});

describe('selecionar lembrete para uma ida Mercado', () => {
  it('seleciona o MESMO registro, preserva autor/nome/qty/bought/event_id e incrementa version', async () => {
    const trip = await event('a1', 200);
    const r = await reminder('a1', 201);
    const prev = await item(r);
    const count = (await rows('service', `select count(*)::int c from public.shopping_items`))[0].c;
    const up = (await rows('a2', `update public.shopping_items set trip_event_id=$2 where id=$1 and version=1 returning *`, [r, trip]))[0];
    expect(up.id).toBe(r);
    expect(up.author_id).toBe(U.a1);
    expect(up.trip_event_id).toBe(trip);
    expect(up.version).toBe(prev.version + 1);
    for (const k of ['name', 'qty', 'note', 'bought', 'event_id', 'category', 'legacy_id', 'created_at']) expect(up[k], k).toEqual(prev[k]);
    expect((await rows('service', `select count(*)::int c from public.shopping_items`))[0].c).toBe(count);
  });

  it('lembrete antigo (criado antes da migração) pode ser selecionado sem mudar autor', async () => {
    const trip = await event('a2', 210);
    const up = (await rows('a1', `update public.shopping_items set trip_event_id=$2 where id=$1 returning author_id, trip_event_id`, [OLD_REMINDER, trip]))[0];
    expect(up).toEqual({ author_id: U.a2, trip_event_id: trip });
  });

  it('autor continua imutável e version stale continua 40001', async () => {
    const r = await reminder('a1', 220);
    expect(await errCode('a2', `update public.shopping_items set author_id=$2 where id=$1`, [r, U.a2])).toBe('42501');
    const trip = await event('a1', 221);
    await as('a1', `update public.shopping_items set note='n' where id=$1`, [r]);
    expect(await errCode('a2', `update public.shopping_items set trip_event_id=$2, version=1 where id=$1`, [r, trip])).toBe('40001');
  });

  it('recusa ida de outro grupo (insert e update) e outro grupo não vê nem altera', async () => {
    const tripA = await event('a1', 230);
    await as('b1', `insert into public.events (id,title,kind,has_list) values ($1,'Ida B','mercado',true)`, [id(231)]);
    expect(await errCode('b1', `insert into public.shopping_items (name,category,trip_event_id) values ('x','mercado',$1)`, [tripA])).toBe('23503');
    const rB = (await rows('b1', `insert into public.shopping_items (name,category) values ('x','mercado') returning id`))[0].id;
    expect(await errCode('b1', `update public.shopping_items set trip_event_id=$2 where id=$1`, [rB, tripA])).toBe('23503');
    const rA = await reminder('a1', 232);
    expect(await errCode('a1', `update public.shopping_items set trip_event_id=$2 where id=$1`, [rA, id(231)])).toBe('23503');
    expect((await as('b1', `update public.shopping_items set trip_event_id=null where id=$1`, [rA])).affectedRows).toBe(0);
    expect(await rows('b1', `select * from public.shopping_items where id=$1`, [rA])).toHaveLength(0);
  });

  it('service_role também não cruza grupos (FK composta)', async () => {
    const tripA = await event('a1', 235);
    const rB = (await rows('b1', `insert into public.shopping_items (name,category) values ('x','mercado') returning id`))[0].id;
    expect(await errCode('service', `update public.shopping_items set trip_event_id=$2 where id=$1`, [rB, tripA])).toBe('23503');
  });

  it.each([
    ['kind diferente', 300, { kind: 'cinema' }],
    ['sem lista', 310, { has_list: false }],
    ['arquivado', 320, { archived: true }],
    ['concluído', 330, { status: 'Fizemos' }],
  ])('recusa novo vínculo para evento %s', async (_label, n, over) => {
    const ev = await event('a1', n, over);
    const r = await reminder('a1', n + 1);
    expect(await errCode('a2', `update public.shopping_items set trip_event_id=$2 where id=$1`, [r, ev])).toBe('23514');
    expect(await errCode('a2', `insert into public.shopping_items (name,category,trip_event_id) values ('x','mercado',$1)`, [ev])).toBe('23514');
    expect((await item(r)).trip_event_id).toBeNull();
  });

  it('somente lembrete avulso da categoria mercado', async () => {
    const trip = await event('a1', 400);
    expect(await errCode('a1', `insert into public.shopping_items (name,category,trip_event_id) values ('x','casa',$1)`, [trip])).toBe('23514');
    expect(await errCode('a1', `insert into public.shopping_items (name,category,event_id,trip_event_id) values ('x','mercado',$1,$1)`, [trip])).toBe('23514');
    expect(await errCode('a1', `update public.shopping_items set trip_event_id=$2 where id=$1`, [LEGACY_ITEM, trip])).toBe('23514');
    const r = await reminder('a1', 401, { trip_event_id: trip });
    expect(await errCode('a1', `update public.shopping_items set category='casa' where id=$1`, [r])).toBe('23514');
  });

  it('trocar de ida valida a nova ida', async () => {
    const t1 = await event('a1', 410);
    const t2 = await event('a1', 411, { status: 'Fizemos' });
    const t3 = await event('a1', 412);
    const r = await reminder('a1', 413, { trip_event_id: t1 });
    expect(await errCode('a1', `update public.shopping_items set trip_event_id=$2 where id=$1`, [r, t2])).toBe('23514');
    expect((await rows('a1', `update public.shopping_items set trip_event_id=$2 where id=$1 returning trip_event_id`, [r, t3]))[0].trip_event_id).toBe(t3);
  });
});

describe('listas antigas por event_id', () => {
  it('event_id continua imutável e a lista dedicada continua funcionando', async () => {
    expect(await errCode('a2', `update public.shopping_items set event_id=null where id=$1`, [LEGACY_ITEM])).toBe('42501');
    expect(await errCode('a2', `update public.shopping_items set event_id=$2 where id=$1`, [OLD_REMINDER, LEGACY_LIST])).toBe('42501');
    expect(await errCode('a2', `insert into public.shopping_items (name,category,event_id) values ('Novo da lista','mercado',$1)`, [LEGACY_LIST])).toBeNull();
    expect((await rows('a2', `update public.shopping_items set bought=true where id=$1 returning bought`, [LEGACY_ITEM]))[0].bought).toBe(true);
    expect(await rows('a1', `select id from public.shopping_items where event_id=$1`, [LEGACY_LIST])).toHaveLength(2);
  });
});

describe('histórico, soltar e mudança de kind', () => {
  it('concluir/arquivar/desligar lista mantém a seleção; editar o item não revalida; soltar é permitido', async () => {
    const trip = await event('a1', 500);
    const r = await reminder('a2', 501, { trip_event_id: trip });
    await as('a1', `update public.events set status='Fizemos' where id=$1`, [trip]);
    await as('a1', `update public.events set archived=true, has_list=false where id=$1`, [trip]);
    expect((await item(r)).trip_event_id).toBe(trip);
    const bought = (await rows('a1', `update public.shopping_items set bought=true, qty='3' where id=$1 returning trip_event_id, bought`, [r]))[0];
    expect(bought).toEqual({ trip_event_id: trip, bought: true });
    const freed = (await rows('a1', `update public.shopping_items set trip_event_id=null where id=$1 returning *`, [r]))[0];
    expect(freed.trip_event_id).toBeNull();
    expect(freed.author_id).toBe(U.a2);
    expect(await errCode('a1', `update public.shopping_items set trip_event_id=$2 where id=$1`, [r, trip])).toBe('23514');
  });

  it('recusa trocar kind de ida Mercado com itens selecionados; após soltar, permite e o lembrete fica', async () => {
    const trip = await event('a1', 510);
    const r = await reminder('a1', 511, { trip_event_id: trip });
    expect(await errCode('a2', `update public.events set kind='cinema' where id=$1`, [trip])).toBe('23514');
    expect((await item(r)).trip_event_id).toBe(trip);
    expect(await errCode('a2', `update public.events set title='Outro título', status='Combinado' where id=$1`, [trip])).toBeNull();
    await as('a2', `update public.shopping_items set trip_event_id=null where id=$1`, [r]);
    expect(await errCode('a2', `update public.events set kind='cinema' where id=$1`, [trip])).toBeNull();
    expect(await item(r)).toBeTruthy();
  });

  it('mudar kind de ida Mercado sem seleções continua livre', async () => {
    const trip = await event('a1', 520);
    expect(await errCode('a1', `update public.events set kind='parque' where id=$1`, [trip])).toBeNull();
    expect(await errCode('a1', `update public.events set kind='mercado' where id=$1`, [trip])).toBeNull();
  });
});

describe('excluir evento', () => {
  it('solta o lembrete (SET NULL só na trip), incrementa version, mantém autor; itens dedicados seguem cascade legado', async () => {
    const trip = await event('a1', 600);
    const r = await reminder('a2', 601, { trip_event_id: trip });
    const dedicated = await reminder('a1', 602, { event_id: trip });
    const prev = await item(r);
    expect((await as('a1', `delete from public.events where id=$1`, [trip])).affectedRows).toBe(1);
    const after = await item(r);
    expect(after).toBeTruthy();
    expect(after.trip_event_id).toBeNull();
    expect(after.group_id).toBe(GA);
    expect(after.author_id).toBe(U.a2);
    expect(after.version).toBe(prev.version + 1);
    expect(after.name).toBe(prev.name);
    expect(await item(dedicated)).toBeUndefined();
  });

  it('exclusão de ida já concluída/arquivada também solta sem bater na validação', async () => {
    const trip = await event('a1', 610);
    const r = await reminder('a1', 611, { trip_event_id: trip });
    await as('a1', `update public.events set status='Fizemos', archived=true where id=$1`, [trip]);
    expect(await errCode('a2', `delete from public.events where id=$1`, [trip])).toBeNull();
    expect((await item(r)).trip_event_id).toBeNull();
  });
});

describe('concorrência (sessão única no PGlite: prova o modo de lock e as duas ordens)', () => {
  // HEAP_XMAX_KEYSHR_LOCK 0x10 | HEAP_XMAX_EXCL_LOCK 0x40 = FOR SHARE; HEAP_XMAX_LOCK_ONLY 0x80.
  // A FK sozinha pegaria só KEY SHARE (0x10), que não bloqueia update de kind/status/archived.
  it('novo vínculo segura a linha do evento em FOR SHARE até o commit', async () => {
    const trip = await event('a1', 700);
    const r = await reminder('a1', 701);
    const mask = await db.transaction(async (tx) => {
      await tx.query(`set local role authenticated`);
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: U.a2, role: 'authenticated' })]);
      await tx.query(`update public.shopping_items set trip_event_id=$2 where id=$1`, [r, trip]);
      await tx.query(`reset role`);
      const ctid = (await tx.query<{ ctid: string }>(`select ctid::text from public.events where id=$1`, [trip])).rows[0].ctid;
      const [page, lp] = ctid.slice(1, -1).split(',').map(Number);
      return (await tx.query<{ m: number }>(`select t_infomask m from heap_page_items(get_raw_page('public.events', $1)) where lp=$2`, [page, lp])).rows[0].m;
    });
    expect(mask & 0x50).toBe(0x50);
    expect(mask & 0x80).toBe(0x80);
  });

  it('evento-primeiro: kind alterado antes do vínculo é recusado; vínculo-primeiro: troca de kind recusada', async () => {
    const t1 = await event('a1', 710);
    const r1 = await reminder('a1', 711);
    await as('a2', `update public.events set kind='parque' where id=$1`, [t1]);
    expect(await errCode('a1', `update public.shopping_items set trip_event_id=$2 where id=$1`, [r1, t1])).toBe('23514');
    const t2 = await event('a1', 712);
    await as('a1', `update public.shopping_items set trip_event_id=$2 where id=$1`, [r1, t2]);
    expect(await errCode('a2', `update public.events set kind='parque' where id=$1`, [t2])).toBe('23514');
  });
});
