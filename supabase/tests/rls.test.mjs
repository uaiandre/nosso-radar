// Testes de schema/RLS em PGlite (Postgres real em WASM) com ambiente Supabase SIMULADO.
// Não é integração com Supabase real: Auth/PostgREST/Storage/Realtime são substituídos por
// papéis + claims JWT via set_config + tabelas mínimas (supabase_mocks.sql).
// Uso: node supabase/tests/rls.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', 'migrations');

const U = {
  a1: '00000000-0000-4000-8000-0000000000a1',
  a2: '00000000-0000-4000-8000-0000000000a2',
  b1: '00000000-0000-4000-8000-0000000000b1',
  b2: '00000000-0000-4000-8000-0000000000b2',
  outsider: '00000000-0000-4000-8000-0000000000ff',
  extra: '00000000-0000-4000-8000-0000000000ee',
  c1: '00000000-0000-4000-8000-0000000000c1',
  c2: '00000000-0000-4000-8000-0000000000c2',
};
const uuid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const db = await PGlite.create();
await db.exec(readFileSync(join(here, 'supabase_mocks.sql'), 'utf8'));
for (const f of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
  await db.exec(readFileSync(join(migrationsDir, f), 'utf8'));
}

await db.query(`insert into auth.users (id, email) select unnest($1::uuid[]), null`, [Object.values(U)]);
const GA = (await db.query(`select private.admin_provision_couple('Grupo sintético A', $1, 'Pessoa A1', $2, 'Pessoa A2') as g`, [U.a1, U.a2])).rows[0].g;
const GB = (await db.query(`select private.admin_provision_couple('Grupo sintético B', $1, 'Pessoa B1', $2, 'Pessoa B2') as g`, [U.b1, U.b2])).rows[0].g;

async function as(who, sql, params = []) {
  const role = who === 'anon' ? 'anon' : who === 'service' ? 'service_role' : 'authenticated';
  return db.transaction(async (tx) => {
    await tx.query(`set local role ${role}`);
    if (U[who]) await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: U[who], role })]);
    return tx.query(sql, params);
  });
}
async function err(who, sql, params = []) {
  try { await as(who, sql, params); } catch (e) { return e.code || 'ERR'; }
  return null;
}

let pass = 0; const failures = [];
function check(name, cond, detail) {
  if (cond) pass++; else failures.push(`${name}${detail === undefined ? '' : ' :: ' + JSON.stringify(detail)}`);
}
const rows = async (who, sql, p) => (await as(who, sql, p)).rows;
const affected = async (who, sql, p) => (await as(who, sql, p)).affectedRows ?? 0;

// ---------- catálogo / grants ----------
{
  const t = await db.query(`select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and relkind='r'`);
  check('RLS habilitado em todas as tabelas public', t.rows.length === 11 && t.rows.every((r) => r.relrowsecurity), t.rows);
  const anonPriv = await db.query(`select count(*)::int c from information_schema.role_table_grants where grantee='anon' and table_schema='public'`);
  check('anon sem nenhum privilégio em public', anonPriv.rows[0].c === 0);
  const pub = (await db.query(`select tablename from pg_publication_tables where pubname='supabase_realtime'`)).rows.map((r) => r.tablename);
  check('realtime sem gifts', !pub.includes('gifts'), pub);
  check('realtime com 8 compartilhadas', ['profiles','places','events','interests','place_seen','shopping_items','event_comments','special_dates'].every((x) => pub.includes(x)), pub);
  const sd = (await db.query(`select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='private' and prosecdef and (proconfig is null or not ('search_path=""' = any(proconfig)))`)).rows;
  check('security definer privadas com search_path fixo', sd.length === 0, sd);
  const bucket = (await db.query(`select public from storage.buckets where id='avatars'`)).rows[0];
  check('bucket avatars privado', bucket && bucket.public === false);
}

// ---------- anon e terceiro ----------
check('anon select places negado', (await err('anon', `select * from public.places`)) === '42501');
check('anon insert places negado', (await err('anon', `insert into public.places (title,type) values ('x','casa')`)) === '42501');
check('anon select gifts negado', (await err('anon', `select * from public.gifts`)) === '42501');
check('anon rpc import negado', (await err('anon', `select public.import_legacy_places($1, '[]'::jsonb)`, [GA])) === '42501');
check('anon sem acesso a private', (await err('anon', `select private.current_group_id()`)) === '42501');
check('terceiro autenticado não vê grupos', (await rows('outsider', `select * from public.groups`)).length === 0);
check('terceiro não insere lugar', (await err('outsider', `insert into public.places (title,type) values ('x','casa')`)) !== null);
check('terceiro forçando group_id A negado', (await err('outsider', `insert into public.places (group_id,author_id,title,type) values ($1,$2,'x','casa')`, [GA, U.outsider])) !== null);

// ---------- grupos / membros / perfis ----------
check('membro vê só o próprio grupo', (await rows('a1', `select id from public.groups`)).map((r) => r.id).join() === GA);
check('membro vê 2 membros sem recursão', (await rows('a2', `select * from public.group_members`)).length === 2);
check('B não vê membros de A', (await rows('b1', `select * from public.group_members where group_id=$1`, [GA])).length === 0);
check('cliente não cria grupo', (await err('a1', `insert into public.groups (name) values ('x')`)) === '42501');
check('cliente não cria membership', (await err('outsider', `insert into public.group_members (group_id,user_id) values ($1,$2)`, [GA, U.outsider])) === '42501');
check('cliente não cria profile', (await err('outsider', `insert into public.profiles (user_id,group_id,display_name) values ($1,$2,'x')`, [U.outsider, GA])) === '42501');
check('grupo limitado a 2 membros', await db.query(`insert into public.group_members (group_id,user_id) values ($1,$2)`, [GA, U.extra]).then(() => false, (e) => e.code === '23514'));
check('perfil: muda o próprio nome', (await affected('a1', `update public.profiles set display_name='Novo A1' where user_id=$1`, [U.a1])) === 1);
check('perfil: não muda o do parceiro', (await affected('a1', `update public.profiles set display_name='hack' where user_id=$1`, [U.a2])) === 0);
check('perfil: cliente não altera avatar_path', (await err('a1', `update public.profiles set avatar_path=null where user_id=$1`, [U.a1])) === '42501');
check('perfil: B não lê perfis de A', (await rows('b1', `select * from public.profiles where group_id=$1`, [GA])).length === 0);

// ---------- lugares ----------
const P1 = uuid(1);
{
  const r = (await rows('a1', `insert into public.places (id,title,type,version,created_at) values ($1,'Lugar sintético','restaurante',99,'2000-01-01') returning *`, [P1]))[0];
  check('insert: group/author pelo servidor', r.group_id === GA && r.author_id === U.a1, r);
  check('insert: version=1 forçada', r.version === 1);
  check('insert: created_at do servidor', new Date(r.created_at).getFullYear() > 2000);
  check('parceiro lê lugar', (await rows('a2', `select * from public.places where id=$1`, [P1])).length === 1);
  check('outro grupo não lê', (await rows('b1', `select * from public.places where id=$1`, [P1])).length === 0);
  check('outro grupo update 0 linhas', (await affected('b1', `update public.places set title='x' where id=$1`, [P1])) === 0);
  check('outro grupo delete 0 linhas', (await affected('b1', `delete from public.places where id=$1`, [P1])) === 0);
  check('spoof author_id negado', (await err('a1', `insert into public.places (title,type,author_id) values ('x','casa',$1)`, [U.a2])) === '42501');
  check('spoof group_id negado', (await err('a1', `insert into public.places (title,type,group_id) values ('x','casa',$1)`, [GB])) !== null);

  const up = (await rows('a2', `update public.places set title='Editado' where id=$1 and version=1 returning version, updated_at, created_at`, [P1]))[0];
  check('update otimista incrementa version', up && up.version === 2, up);
  check('update preserva created_at', up && new Date(up.created_at).getTime() === new Date(r.created_at).getTime());
  check('update stale por filtro = 0 linhas', (await affected('a1', `update public.places set title='stale' where id=$1 and version=1`, [P1])) === 0);
  check('update com version antiga no payload = 40001', (await err('a1', `update public.places set title='stale', version=1 where id=$1`, [P1])) === '40001');
  check('author_id imutável', (await err('a2', `update public.places set author_id=$2 where id=$1`, [P1, U.a2])) === '42501');
  check('group_id imutável', (await err('a1', `update public.places set group_id=$2 where id=$1`, [P1, GB])) !== null);
  check('id imutável', (await err('a1', `update public.places set id=$2 where id=$1`, [P1, uuid(999)])) === '42501');
  check('legacy_id imutável', (await err('a1', `update public.places set legacy_id=5 where id=$1`, [P1])) === '42501');

  const bad = [
    ['lat sem lng', `insert into public.places (title,type,lat) values ('x','casa',-23.5)`],
    ['lat fora', `insert into public.places (title,type,lat,lng) values ('x','casa',100,10)`],
    ['tipo inválido', `insert into public.places (title,type) values ('x','foguete')`],
    // Metadata de outro tipo e agora permitida para preservar dados em mudanca de tipo.
    ['custo negativo', `insert into public.places (title,type,cost) values ('x','bar',-1)`],
    ['culinária inválida', `insert into public.places (title,type,cuisine) values ('x','restaurante','marciana')`],
    ['cost_kind individual em lugar', `insert into public.places (title,type,cost_kind) values ('x','bar','individual')`],
    ['título vazio', `insert into public.places (title,type) values ('  ','casa')`],
    ['categoria repetida', `insert into public.places (title,type,categories) values ('x','casa',array['a','a'])`],
  ];
  for (const [n, sql] of bad) check(`lugar: ${n} rejeitado`, (await err('a1', sql)) === '23514', n);
  check('lugar: custo em parque preservavel', (await err('a1', `insert into public.places (title,type,cost) values ('x','parque',10)`)) === null);
  check('lugar: culinária em mercado preservavel', (await err('a1', `insert into public.places (title,type,cuisine) values ('x','mercado','italiana')`)) === null);
  check('lugar: vegano em parque preservavel', (await err('a1', `insert into public.places (title,type,vegan) values ('x','parque','yes')`)) === null);
  check('lugar válido com coords/culinária/vegano/custo', (await err('a1', `insert into public.places (title,type,lat,lng,cuisine,vegan,cost,cost_kind,categories) values ('x','restaurante',-23.55,-46.63,'japonesa','yes',80,'total',array['Comer'])`)) === null);
  check('mercado com vegano ok', (await err('a1', `insert into public.places (title,type,vegan) values ('x','mercado','no')`)) === null);
}

// ---------- eventos ----------
const PB = uuid(2), E1 = uuid(10), E2 = uuid(11);
{
  await as('b1', `insert into public.places (id,title,type) values ($1,'Lugar B','casa')`, [PB]);
  check('evento ligado a lugar de outro grupo negado', (await err('a1', `insert into public.events (title,place_id) values ('x',$1)`, [PB])) === '23503');
  check('expected_for de outro grupo negado', (await err('a1', `insert into public.events (title,expected_for) values ('x',$1)`, [U.b1])) === '23503');
  check('person_costs com não-membro negado', (await err('a1', `insert into public.events (title,cost_kind,person_costs) values ('x','individual',$1)`, [JSON.stringify({ [U.b1]: 10 })])) === '23514');
  check('person_costs negativo negado', (await err('a1', `insert into public.events (title,person_costs) values ('x',$1)`, [JSON.stringify({ [U.a1]: -1 })])) === '23514');
  check('person_costs chave não-uuid negada', (await err('a1', `insert into public.events (title,person_costs) values ('x','{"André":1}')`)) === '23514');
  check('niche com valor não-texto negado', (await err('a1', `insert into public.events (title,niche) values ('x','{"filme":1}')`)) === '23514');
  check('time sem date negado', (await err('a1', `insert into public.events (title,time) values ('x','20:00')`)) === '23514');
  check('time inválido negado', (await err('a1', `insert into public.events (title,date,time) values ('x','2027-01-15','25:00')`)) === '23514');
  check('status inválido negado', (await err('a1', `insert into public.events (title,status) values ('x','Talvez')`)) === '23514');

  const e = (await rows('a1', `insert into public.events (id,title,place_id,expected_for,status,cost_kind,person_costs,niche,date,time,completed_at,completed_by,previous_status)
    values ($1,'Evento sintético',$2,$3,'Combinado','individual',$4,'{"filme":"x"}','2027-01-15','20:30','2000-01-01',$3,'Ideia') returning *`,
    [E1, P1, U.a2, JSON.stringify({ [U.a1]: 30, [U.a2]: null })]))[0];
  check('insert ignora completed/previous do cliente', e.completed_at === null && e.completed_by === null && e.previous_status === null, e);
  check('evento: time HH:MM e date', e.time === '20:30');

  const done = (await rows('a2', `update public.events set status='Fizemos', completed_by=$2 where id=$1 and version=1 returning *`, [E1, U.a1]))[0];
  check('concluir: completed_by=auth.uid()', done.completed_by === U.a2, done);
  check('concluir: completed_at servidor', done.completed_at !== null);
  check('concluir: previous_status=Combinado', done.previous_status === 'Combinado');
  check('concluir não apaga lugar', (await rows('a1', `select 1 from public.places where id=$1`, [P1])).length === 1);
  check('cliente não altera completed_at', (await rows('a1', `update public.events set completed_at='2001-01-01', previous_status='Ideia' where id=$1 returning completed_at, previous_status`, [E1]))
    .every((r) => new Date(r.completed_at).getTime() === new Date(done.completed_at).getTime() && r.previous_status === 'Combinado'));
  const reopened = (await rows('a1', `update public.events set status='Combinado' where id=$1 returning *`, [E1]))[0];
  check('reabrir preserva histórico completed_at/by', reopened.completed_by === U.a2 && reopened.completed_at !== null, reopened);
  check('reabrir preserva previous_status', reopened.previous_status === 'Combinado' && reopened.status === 'Combinado');
  check('evento: version a cada update', reopened.version === 4, reopened.version);
  const direct = (await rows('a1', `insert into public.events (title,status) values ('Já feito','Fizemos') returning *`))[0];
  check('insert Fizemos: completed_by=autor', direct.completed_by === U.a1 && direct.completed_at !== null && direct.previous_status === null);
  check('evento: author imutável', (await err('a2', `update public.events set author_id=$2 where id=$1`, [E1, U.a2])) === '42501');
  check('evento: mover para lugar de outro grupo negado', (await err('a1', `update public.events set place_id=$2 where id=$1`, [E1, PB])) === '23503');
  check('B não lê eventos de A', (await rows('b1', `select * from public.events`)).every((r) => r.group_id === GB));

  await as('a1', `insert into public.events (id,title,place_id) values ($1,'Evento 2',$2)`, [E2, P1]);
}

// ---------- compras ----------
const I1 = uuid(20);
{
  check('item com evento de outro grupo negado', (await err('b1', `insert into public.shopping_items (name,event_id) values ('x',$1)`, [E1])) === '23503');
  check('item categoria inválida', (await err('a1', `insert into public.shopping_items (name,category) values ('x','roupa')`)) === '23514');
  const it = (await rows('a1', `insert into public.shopping_items (id,name,event_id,category) values ($1,'Item sintético',$2,'mercado') returning *`, [I1, E2]))[0];
  check('item criado', it && it.author_id === U.a1 && it.version === 1);
  check('parceiro marca comprado', (await rows('a2', `update public.shopping_items set bought=true where id=$1 and version=1 returning version`, [I1]))[0]?.version === 2);
  check('item: event_id imutável', (await err('a2', `update public.shopping_items set event_id=null where id=$1`, [I1])) === '42501');
  check('item avulso ok', (await err('a2', `insert into public.shopping_items (name,category) values ('Avulso','casa')`)) === null);
}

// ---------- comentários ----------
const C1 = uuid(30);
{
  await as('a1', `insert into public.event_comments (id,event_id,text) values ($1,$2,'Comentário sintético')`, [C1, E2]);
  check('comentário: spoof autor negado', (await err('a1', `insert into public.event_comments (event_id,text,author_id) values ($1,'x',$2)`, [E2, U.a2])) === '42501');
  check('comentário: evento de outro grupo negado', (await err('b1', `insert into public.event_comments (event_id,text) values ($1,'x')`, [E2])) === '23503');
  check('comentário: parceiro lê', (await rows('a2', `select * from public.event_comments where id=$1`, [C1])).length === 1);
  check('comentário: parceiro não edita', (await affected('a2', `update public.event_comments set text='hack' where id=$1`, [C1])) === 0);
  check('comentário: parceiro não exclui', (await affected('a2', `delete from public.event_comments where id=$1`, [C1])) === 0);
  check('comentário: autor edita', (await rows('a1', `update public.event_comments set text='Editado' where id=$1 and version=1 returning version`, [C1]))[0]?.version === 2);
  check('comentário: event_id imutável', (await err('a1', `update public.event_comments set event_id=$2 where id=$1`, [C1, E1])) === '42501');
  check('comentário: B não lê', (await rows('b1', `select * from public.event_comments`)).length === 0);
}

// ---------- interesse / visto ----------
{
  const up = `insert into public.interests (event_id) values ($1) on conflict do nothing`;
  check('interesse próprio', (await affected('a1', up, [E2])) === 1);
  check('upsert repetido sem erro', (await affected('a1', up, [E2])) === 0);
  check('interesse: user_id do servidor', (await rows('a2', `select user_id, group_id from public.interests where event_id=$1`, [E2]))[0]?.user_id === U.a1);
  check('interesse em nome do parceiro negado', (await err('a1', `insert into public.interests (event_id,user_id) values ($1,$2)`, [E1, U.a2])) === '42501');
  check('interesse: parceiro não remove o meu', (await affected('a2', `delete from public.interests where event_id=$1 and user_id=$2`, [E2, U.a1])) === 0);
  check('interesse: sem update', (await err('a1', `update public.interests set created_at=now()`)) === '42501');
  check('interesse cross-group negado', (await err('b1', `insert into public.interests (event_id) values ($1)`, [E2])) === '23503');
  check('interesse: B não lê', (await rows('b1', `select * from public.interests`)).length === 0);
  check('visto próprio', (await affected('a2', `insert into public.place_seen (place_id) values ($1) on conflict do nothing`, [P1])) === 1);
  check('visto em nome do parceiro negado', (await err('a2', `insert into public.place_seen (place_id,user_id) values ($1,$2)`, [P1, U.a1])) === '42501');
  check('visto: parceiro não remove', (await affected('a1', `delete from public.place_seen where place_id=$1`, [P1])) === 0);
  check('visto cross-group negado', (await err('b1', `insert into public.place_seen (place_id) values ($1)`, [P1])) === '23503');
  check('visto: dono remove', (await affected('a2', `delete from public.place_seen where place_id=$1`, [P1])) === 1);
}

// ---------- presentes ----------
const G1 = uuid(40);
{
  const g = (await rows('a1', `insert into public.gifts (id,recipient,idea,url) values ($1,'Destinatário sintético','Ideia sintética','https://exemplo.invalid/x') returning *`, [G1]))[0];
  check('gift: owner do servidor', g.owner_id === U.a1 && g.group_id === GA);
  check('gift: parceiro NÃO lê', (await rows('a2', `select * from public.gifts`)).length === 0);
  check('gift: parceiro não conta via filtro', (await rows('a2', `select count(*)::int c from public.gifts where id=$1`, [G1]))[0].c === 0);
  check('gift: parceiro update 0', (await affected('a2', `update public.gifts set idea='x' where id=$1`, [G1])) === 0);
  check('gift: parceiro delete 0', (await affected('a2', `delete from public.gifts where id=$1`, [G1])) === 0);
  check('gift: parceiro cria em nome do dono negado', (await err('a2', `insert into public.gifts (recipient,idea,owner_id) values ('x','y',$1)`, [U.a1])) === '42501');
  check('gift: outro grupo não lê', (await rows('b1', `select * from public.gifts`)).length === 0);
  check('gift: owner imutável', (await err('a1', `update public.gifts set owner_id=$2 where id=$1`, [G1, U.a2])) !== null);
  check('gift: javascript: url negada', (await err('a1', `insert into public.gifts (recipient,idea,url) values ('x','y','javascript:alert(1)')`)) === '23514');
  check('gift: url sem esquema negada', (await err('a1', `insert into public.gifts (recipient,idea,url) values ('x','y','exemplo.com')`)) === '23514');
  check('gift: destinatário obrigatório', (await err('a1', `insert into public.gifts (recipient,idea) values ('','y')`)) === '23514');
  check('gift: dono edita', (await rows('a1', `update public.gifts set note='n' where id=$1 and version=1 returning version`, [G1]))[0]?.version === 2);
  check('gift: dono exclui', (await affected('a1', `delete from public.gifts where id=$1`, [G1])) === 1);
}

// ---------- datas especiais ----------
{
  const ok = [[29, 2, null], [29, 2, 2024], [15, 1, null], [31, 12, 1990], [30, 4, null]];
  for (const [d, m, y] of ok) check(`data ${d}/${m}/${y} aceita`, (await err('a1', `insert into public.special_dates (title,day,month,start_year) values ('Data sintética',$1,$2,$3)`, [d, m, y])) === null);
  const bad = [[29, 2, 2023], [29, 2, 1900], [30, 2, null], [31, 4, null], [0, 1, null], [1, 13, null], [32, 1, null], [1, 1, 1800]];
  for (const [d, m, y] of bad) check(`data ${d}/${m}/${y} rejeitada`, (await err('a1', `insert into public.special_dates (title,day,month,start_year) values ('x',$1,$2,$3)`, [d, m, y])) === '23514');
  check('datas: B não lê', (await rows('b1', `select * from public.special_dates`)).length === 0);
  check('datas: parceiro edita', (await affected('a2', `update public.special_dates set title='Editada' where day=15 and month=1`)) === 1);
}

// ---------- exclusões em cadeia ----------
{
  const q = `select id, group_id, author_id, place_id, version, status, previous_status, completed_at, completed_by from public.events where id in ($1,$2) order by id`;
  const before = await rows('a1', q, [E1, E2]);
  await as('a2', `delete from public.places where id=$1`, [P1]);
  const ev = await rows('a1', q, [E1, E2]);
  check('apagar lugar mantém eventos com place_id null', ev.length === 2 && ev.every((r) => r.place_id === null), ev);
  check('SET NULL preserva group/autor/status/conclusão', ev.every((r, i) => r.group_id === GA && r.author_id === before[i].author_id
    && r.status === before[i].status && r.previous_status === before[i].previous_status && r.completed_by === before[i].completed_by
    && String(r.completed_at) === String(before[i].completed_at)), { before, ev });
  check('SET NULL incrementa version (conflito visível a rascunhos)', ev.every((r, i) => r.version === before[i].version + 1), ev.map((r) => r.version));
  await as('a2', `delete from public.events where id=$1`, [E2]);
  check('apagar evento remove itens/comentários/interesses', (await rows('a1', `select
      (select count(*) from public.shopping_items where id=$1)::int i,
      (select count(*) from public.event_comments where id=$2)::int c,
      (select count(*) from public.interests where event_id=$3)::int t`, [I1, C1, E2]))[0].i === 0);
}

// ---------- storage avatars ----------
{
  const path = `${GA}/${U.a1}/avatar1.webp`;
  check('cliente não faz upload direto', (await err('a1', `insert into storage.objects (bucket_id,name,owner) values ('avatars',$1,$2)`, [path, U.a1])) === '42501');
  await db.query(`insert into storage.objects (bucket_id,name,owner) values ('avatars',$1,$2)`, [path, U.a1]);
  check('parceiro lê avatar', (await rows('a2', `select name from storage.objects where bucket_id='avatars'`)).length === 1);
  check('outro grupo não lê avatar', (await rows('b1', `select name from storage.objects`)).length === 0);
  check('terceiro não lê avatar', (await rows('outsider', `select name from storage.objects`)).length === 0);
  check('anon não lê avatar', (await rows('anon', `select name from storage.objects`)).length === 0);
  check('dono não sobrescreve via cliente', (await affected('a1', `update storage.objects set name=name where bucket_id='avatars'`)) === 0);
  check('dono não exclui via cliente', (await affected('a1', `delete from storage.objects where bucket_id='avatars'`)) === 0);
  check('authenticated não chama set_avatar_path', (await err('a1', `select public.set_avatar_path($1,$2)`, [U.a1, path])) === '42501');
  check('service_role define avatar', (await rows('service', `select (public.set_avatar_path($1,$2)).avatar_path p`, [U.a1, path]))[0].p === path);
  check('service_role update direto com lock otimista', (await affected('service', `update public.profiles set avatar_path=$3 where user_id=$1 and group_id=$2 and avatar_path=$4`, [U.a1, GA, `${GA}/${U.a1}/avatar2.webp`, path])) === 1);
  check('avatar de outro usuário rejeitado', (await err('service', `select public.set_avatar_path($1,$2)`, [U.a2, path])) === '23514');
  check('avatar caminho inválido rejeitado', (await err('service', `select public.set_avatar_path($1,$2)`, [U.a1, `${GA}/${U.a1}/../x.svg`])) === '23514');
}

// ---------- importação legado ----------
{
  const item = (n, author, extra = {}) => ({ legacy_id: n, author_id: author, title: `Lugar legado ${n}`, type: 'restaurante', description: '',
    categories: ['Comer'], cuisine: 'italiana', vegan: 'unknown', address: '', lat: -23.5, lng: -46.6, cost: 50, cost_kind: 'person', ...extra });
  const call = (who, g, arr) => as(who, `select public.import_legacy_places($1,$2::jsonb) r`, [g, JSON.stringify(arr)]);
  const r1 = (await call('a1', GA, [item(1, U.a1), item(2, U.a2), item(3, U.a2, { type: 'parque', cuisine: '', cost: null, lat: null, lng: null })])).rows[0].r;
  check('import: imported 3', r1.imported === 3 && r1.skipped === 0, r1);
  const authors = await rows('a2', `select legacy_id, author_id, version from public.places where legacy_id is not null order by legacy_id`);
  check('import: preserva autor original', authors[1].author_id === U.a2 && authors[0].author_id === U.a1, authors);
  const r2 = (await call('a2', GA, [item(1, U.a1), item(2, U.a2), item(3, U.a2, { type: 'parque', cuisine: '', cost: null, lat: null, lng: null })])).rows[0].r;
  check('import: idempotente (skipped 3)', r2.imported === 0 && r2.skipped === 3, r2);
  const codeOf = async (who, g, arr) => { try { await call(who, g, arr); return null; } catch (e) { return e.code; } };
  check('import: divergente aborta', (await codeOf('a1', GA, [item(4, U.a1), item(1, U.a1, { title: 'Diferente' })])) === '23505');
  check('import: abort é atômico', (await rows('a1', `select 1 from public.places where legacy_id=4`)).length === 0);
  await as('a2', `update public.places set title='Lugar editado no app' where legacy_id=1`);
  const onlyNew = (await call('a1', GA, [item(4, U.a1)])).rows[0].r;
  check('import: novo lote parcial não altera ID legado editado', onlyNew.imported === 1 && onlyNew.skipped === 0 && (await rows('a1', `select title from public.places where legacy_id=1`))[0].title === 'Lugar editado no app', onlyNew);
  check('import: terceiro negado', (await codeOf('outsider', GA, [item(5, U.a1)])) === '42501');
  check('import: outro grupo negado', (await codeOf('b1', GA, [item(5, U.a1)])) === '42501');
  check('import: autor não-membro negado', (await codeOf('a1', GA, [item(5, U.b1)])) === '22023');
  check('import: chave extra negada', (await codeOf('a1', GA, [item(5, U.a1, { version: 9 })])) === '22023');
  const missing = item(5, U.a1); delete missing.cuisine;
  check('import: chave faltando negada', (await codeOf('a1', GA, [missing])) === '22023');
  const empty = (await call('a1', GA, [])).rows[0].r;
  check('import: lote vazio autenticado não altera nada', empty.imported === 0 && empty.skipped === 0, empty);
  check('import: lote vazio de terceiro negado', (await codeOf('outsider', GA, [])) === '42501');
  check('import: legacy repetido no lote', (await codeOf('a1', GA, [item(6, U.a1), item(6, U.a1)])) === '22023');
  check('import: legacy_id não-inteiro', (await codeOf('a1', GA, [item(1.5, U.a1)])) === '22023');
  check('import: número como texto negado', (await codeOf('a1', GA, [item(7, U.a1, { lat: '-23', lng: '-46' })])) === '22023');
  check('import: metadados preservados ao trocar tipo', (await codeOf('a1', GA, [item(8, U.a1, { type: 'parque' })])) === null);
  check('import: constraints de domínio valem', (await codeOf('a1', GA, [item(18, U.a1, { cost: -1 })])) === '23514');
  check('import: lat sem lng negado', (await codeOf('a1', GA, [item(9, U.a1, { lng: null })])) === '23514');
  check('import: depois do import, autor segue imutável', (await err('a1', `update public.places set author_id=$1 where legacy_id=2`, [U.a1])) === '42501');
  check('import: B não vê importados', (await rows('b1', `select 1 from public.places where legacy_id is not null`)).length === 0);
}

// ---------- revogação de membro ----------
{
  const GC = (await db.query(`select private.admin_provision_couple('Grupo sintético C', $1, 'Pessoa C1', $2, 'Pessoa C2') as g`, [U.c1, U.c2])).rows[0].g;
  await as('c1', `insert into public.places (title,type) values ('Lugar C','casa')`);
  await as('c2', `insert into public.gifts (recipient,idea) values ('Destinatário C','Ideia C')`);
  check('revogação: antes, C2 lê lugar e gift próprio', (await rows('c2', `select 1 from public.places`)).length === 1 && (await rows('c2', `select 1 from public.gifts`)).length === 1);
  const blocked = await db.query(`delete from public.group_members where user_id=$1`, [U.c2]).then(() => null, (e) => e.code);
  check('revogação: membership com dados próprios é bloqueada (FK restrict)', blocked === '23001', blocked);
  await db.query(`delete from public.gifts where owner_id=$1`, [U.c2]);
  await db.query(`delete from public.group_members where user_id=$1`, [U.c2]);
  check('revogação: perfil removido em cascata', (await db.query(`select 1 from public.profiles where user_id=$1`, [U.c2])).rows.length === 0);
  check('revogação: JWT válido sem membership não lê places', (await rows('c2', `select 1 from public.places`)).length === 0);
  check('revogação: não lê gifts', (await rows('c2', `select 1 from public.gifts`)).length === 0);
  check('revogação: não lê membros/perfis', (await rows('c2', `select 1 from public.group_members`)).length === 0 && (await rows('c2', `select 1 from public.profiles`)).length === 0);
  check('revogação: não escreve no antigo grupo', (await err('c2', `insert into public.places (group_id,author_id,title,type) values ($1,$2,'x','casa')`, [GC, U.c2])) !== null);
  check('revogação: C1 continua lendo', (await rows('c1', `select 1 from public.places`)).length === 1);
}

await db.close();
const total = pass + failures.length;
console.log(`RLS/SQL PGlite (ambiente Supabase simulado): ${pass}/${total} verificações OK`);
for (const f of failures) console.log('FALHOU:', f);
process.exit(failures.length ? 1 : 0);
