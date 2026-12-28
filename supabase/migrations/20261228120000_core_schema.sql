-- Nosso Radar: schema principal, RLS e grants.
-- Sem dados reais. Grupo e membros são provisionados por administrador (ver docs/SUPABASE.md).

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Grupo e membros (somente administrador escreve)
-- ---------------------------------------------------------------------------
create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80)
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete restrict,
  user_id uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id),
  -- um usuário pertence a no máximo um grupo: current_group_id() é determinístico
  constraint group_members_one_group_per_user unique (user_id)
);

create or replace function private.tg_group_members_limit()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform 1 from public.groups where id = new.group_id for update;
  if (select count(*) from public.group_members where group_id = new.group_id) >= 2 then
    raise exception 'group_full: um grupo tem no máximo 2 membros' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger group_members_limit before insert on public.group_members
  for each row execute function private.tg_group_members_limit();

create or replace function private.tg_group_members_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'immutable: vínculo de membro não pode ser alterado; remova e recrie' using errcode = '42501';
end $$;

create trigger group_members_no_update before update on public.group_members
  for each row execute function private.tg_group_members_immutable();

-- ---------------------------------------------------------------------------
-- Funções privadas usadas pelas policies (security definer, search_path vazio)
-- ---------------------------------------------------------------------------
create or replace function private.current_group_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select m.group_id from public.group_members m where m.user_id = (select auth.uid())
$$;

create or replace function private.is_member(p_group_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members m
    where m.group_id = p_group_id and m.user_id = (select auth.uid())
  )
$$;

create or replace function private.jsonb_string_map_ok(p jsonb, max_keys int, max_len int)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'object'
    and (select count(*) from jsonb_object_keys(p)) <= max_keys
    and not exists (
      select 1 from jsonb_each(p) e
      where e.key !~ '^[a-z]{1,20}$'
         or jsonb_typeof(e.value) <> 'string'
         or char_length(e.value #>> '{}') > max_len
    )
$$;

create or replace function private.person_costs_shape_ok(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select p is null or (
    jsonb_typeof(p) = 'object'
    and (select count(*) from jsonb_object_keys(p)) <= 2
    and not exists (
      select 1 from jsonb_each(p) e
      where e.key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or jsonb_typeof(e.value) not in ('number', 'null')
         or (jsonb_typeof(e.value) = 'number' and ((e.value)::numeric < 0 or (e.value)::numeric > 9999999999))
    )
  )
$$;

create or replace function private.text_array_ok(p text[], max_items int, max_len int)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(cardinality(p), 0) <= max_items
    and not exists (select 1 from unnest(p) x where x is null or char_length(btrim(x)) = 0 or char_length(x) > max_len)
    and (select count(distinct x) from unnest(p) x) = coalesce(cardinality(p), 0)
$$;

revoke all on all functions in schema private from public, anon;
grant execute on function private.current_group_id() to authenticated, service_role;
grant execute on function private.is_member(uuid) to authenticated, service_role;
grant execute on function private.jsonb_string_map_ok(jsonb, int, int) to authenticated, service_role;
grant execute on function private.person_costs_shape_ok(jsonb) to authenticated, service_role;
grant execute on function private.text_array_ok(text[], int, int) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Triggers genéricos
-- ---------------------------------------------------------------------------
-- Versionadas: version=1 no insert; no update a versão enviada (se enviada) precisa
-- bater com a atual (40001 version_conflict) e o servidor incrementa.
-- TG_ARGV: colunas imutáveis além de id/group_id/created_at (ex.: author_id, event_id).
create or replace function private.tg_versioned()
returns trigger language plpgsql set search_path = '' as $$
declare
  col text;
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_at := now();
    new.updated_at := new.created_at;
    return new;
  end if;
  if new.id is distinct from old.id or new.group_id is distinct from old.group_id then
    raise exception 'immutable: id/group_id não podem mudar' using errcode = '42501';
  end if;
  foreach col in array tg_argv loop
    if (to_jsonb(new) -> col) is distinct from (to_jsonb(old) -> col) then
      raise exception 'immutable: % não pode mudar', col using errcode = '42501';
    end if;
  end loop;
  if new.version is distinct from old.version then
    raise exception 'version_conflict: versão enviada % difere da atual %', new.version, old.version
      using errcode = '40001';
  end if;
  new.version := old.version + 1;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end $$;

create or replace function private.tg_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Perfis (cliente só altera display_name; avatar_path via Edge Function/service_role)
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id uuid primary key,
  group_id uuid not null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  avatar_path text,
  updated_at timestamptz not null default now(),
  foreign key (group_id, user_id) references public.group_members (group_id, user_id) on delete cascade,
  constraint profiles_avatar_path_shape check (
    avatar_path is null or (
      avatar_path like group_id::text || '/' || user_id::text || '/%'
      and avatar_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(webp|png|jpg|jpeg)$'
    )
  )
);

create or replace function private.tg_profiles_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.user_id is distinct from old.user_id or new.group_id is distinct from old.group_id then
    raise exception 'immutable: user_id/group_id do perfil' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_guard before update on public.profiles
  for each row execute function private.tg_profiles_guard();

-- ---------------------------------------------------------------------------
-- Lugares
-- ---------------------------------------------------------------------------
create table public.places (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null default private.current_group_id() references public.groups (id) on delete restrict,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  author_id uuid not null default auth.uid(),
  legacy_id integer check (legacy_id > 0),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  type text not null check (type in ('casa','restaurante','cafe','bar','mercado','loja','parque','cinema','teatro','academia','museu','saude','servico','outro')),
  description text not null default '' check (char_length(description) <= 1500),
  categories text[] not null default '{}' check (private.text_array_ok(categories, 120, 240)),
  cuisine text not null default '' check (cuisine in ('','brasileira','arabe','italiana','japonesa','mexicana','indiana','chinesa','coreana','variada','outra')),
  vegan text not null default 'unknown' check (vegan in ('unknown','yes','no')),
  address text not null default '' check (char_length(address) <= 300),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  cost numeric(12,2) check (cost >= 0 and cost <= 9999999999),
  cost_kind text not null default 'person' check (cost_kind in ('person','total')),
  unique (id, group_id),
  foreign key (group_id, author_id) references public.group_members (group_id, user_id) on delete restrict,
  constraint places_latlng_together check ((lat is null) = (lng is null)),
  constraint places_cuisine_only_food check (cuisine = '' or type in ('restaurante','cafe','bar')),
  constraint places_vegan_only_food check (vegan = 'unknown' or type in ('restaurante','cafe','bar','mercado')),
  constraint places_cost_only_price_types check (cost is null or type in ('restaurante','cafe','bar'))
);
create unique index places_group_legacy_uq on public.places (group_id, legacy_id) where legacy_id is not null;

create trigger places_versioned before insert or update on public.places
  for each row execute function private.tg_versioned('author_id', 'legacy_id');

-- ---------------------------------------------------------------------------
-- Eventos
-- ---------------------------------------------------------------------------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null default private.current_group_id() references public.groups (id) on delete restrict,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  author_id uuid not null default auth.uid(),
  legacy_id integer check (legacy_id > 0),
  place_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  expected_for uuid,
  kind text not null default 'outro' check (kind ~ '^[a-z0-9-]{1,40}$'),
  category text not null default 'Outro' check (char_length(btrim(category)) between 1 and 40),
  art text not null default 'spark' check (art ~ '^[a-z0-9-]{1,40}$'),
  description text not null default '' check (char_length(description) <= 1500),
  destination text not null default '' check (char_length(destination) <= 300),
  status text not null default 'Ideia' check (status in ('Ideia','Combinado','Fizemos')),
  previous_status text check (previous_status in ('Ideia','Combinado')),
  date date,
  time text check (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  cost numeric(12,2) check (cost >= 0 and cost <= 9999999999),
  cost_kind text not null default 'person' check (cost_kind in ('person','total','individual')),
  person_costs jsonb check (private.person_costs_shape_ok(person_costs)),
  niche jsonb not null default '{}' check (private.jsonb_string_map_ok(niche, 12, 300)),
  has_list boolean not null default false,
  purchase_mode text not null default 'juntos' check (purchase_mode in ('juntos','buscar','pedir')),
  archived boolean not null default false,
  completed_at timestamptz,
  completed_by uuid,
  unique (id, group_id),
  foreign key (group_id, author_id) references public.group_members (group_id, user_id) on delete restrict,
  -- referências compostas garantem o mesmo grupo; apagar lugar não apaga evento
  foreign key (place_id, group_id) references public.places (id, group_id) on delete set null (place_id),
  foreign key (group_id, expected_for) references public.group_members (group_id, user_id) on delete set null (expected_for),
  foreign key (group_id, completed_by) references public.group_members (group_id, user_id) on delete set null (completed_by),
  constraint events_time_needs_date check (time is null or date is not null)
);
create unique index events_group_legacy_uq on public.events (group_id, legacy_id) where legacy_id is not null;
create index events_place_idx on public.events (place_id);

-- Transições: concluir grava completed_at/by e previous_status; reabrir mantém o
-- registro da última conclusão e o estado anterior (histórico lógico).
create or replace function private.tg_events_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.previous_status := null;
    if new.status = 'Fizemos' then
      new.completed_at := now();
      new.completed_by := auth.uid();
    else
      new.completed_at := null;
      new.completed_by := null;
    end if;
  else
    new.previous_status := old.previous_status;
    new.completed_at := old.completed_at;
    new.completed_by := old.completed_by;
    if new.status = 'Fizemos' and old.status <> 'Fizemos' then
      new.previous_status := old.status;
      new.completed_at := now();
      new.completed_by := auth.uid();
    end if;
  end if;

  if new.person_costs is not null
     and (tg_op = 'INSERT' or new.person_costs is distinct from old.person_costs)
     and exists (
       select 1 from jsonb_object_keys(new.person_costs) k
       where not exists (
         select 1 from public.group_members m where m.group_id = new.group_id and m.user_id::text = k
       )
     ) then
    raise exception 'invalid_person_costs: chaves precisam ser membros do grupo' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger events_a_status before insert or update on public.events
  for each row execute function private.tg_events_status();
create trigger events_b_versioned before insert or update on public.events
  for each row execute function private.tg_versioned('author_id', 'legacy_id');

-- ---------------------------------------------------------------------------
-- Interesse (Topo) e "visto" — linhas por usuário, sem update
-- ---------------------------------------------------------------------------
create table public.interests (
  group_id uuid not null default private.current_group_id(),
  event_id uuid not null,
  user_id uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (event_id, user_id),
  foreign key (event_id, group_id) references public.events (id, group_id) on delete cascade,
  foreign key (group_id, user_id) references public.group_members (group_id, user_id) on delete cascade
);

create table public.place_seen (
  group_id uuid not null default private.current_group_id(),
  place_id uuid not null,
  user_id uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (place_id, user_id),
  foreign key (place_id, group_id) references public.places (id, group_id) on delete cascade,
  foreign key (group_id, user_id) references public.group_members (group_id, user_id) on delete cascade
);

create or replace function private.tg_created_now()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.created_at := now();
  return new;
end $$;

create trigger interests_created before insert on public.interests
  for each row execute function private.tg_created_now();
create trigger place_seen_created before insert on public.place_seen
  for each row execute function private.tg_created_now();

-- ---------------------------------------------------------------------------
-- Compras
-- ---------------------------------------------------------------------------
create table public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null default private.current_group_id() references public.groups (id) on delete restrict,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  author_id uuid not null default auth.uid(),
  event_id uuid,
  legacy_id integer check (legacy_id > 0),
  name text not null check (char_length(btrim(name)) between 1 and 160),
  qty text not null default '' check (char_length(qty) <= 40),
  note text not null default '' check (char_length(note) <= 300),
  category text not null default 'outros' check (category in ('casa','carro','mercado','outros')),
  bought boolean not null default false,
  foreign key (group_id, author_id) references public.group_members (group_id, user_id) on delete restrict,
  foreign key (event_id, group_id) references public.events (id, group_id) on delete cascade
);
create unique index shopping_items_group_legacy_uq on public.shopping_items (group_id, legacy_id) where legacy_id is not null;
create index shopping_items_event_idx on public.shopping_items (event_id);

create trigger shopping_items_versioned before insert or update on public.shopping_items
  for each row execute function private.tg_versioned('author_id', 'event_id', 'legacy_id');

-- ---------------------------------------------------------------------------
-- Conversa do evento
-- ---------------------------------------------------------------------------
create table public.event_comments (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null default private.current_group_id() references public.groups (id) on delete restrict,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  event_id uuid not null,
  author_id uuid not null default auth.uid(),
  text text not null check (char_length(btrim(text)) between 1 and 1000),
  foreign key (group_id, author_id) references public.group_members (group_id, user_id) on delete restrict,
  foreign key (event_id, group_id) references public.events (id, group_id) on delete cascade
);
create index event_comments_event_idx on public.event_comments (event_id);

create trigger event_comments_versioned before insert or update on public.event_comments
  for each row execute function private.tg_versioned('author_id', 'event_id');

-- ---------------------------------------------------------------------------
-- Presentes (estritamente do dono)
-- ---------------------------------------------------------------------------
create table public.gifts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null default private.current_group_id() references public.groups (id) on delete restrict,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  owner_id uuid not null default auth.uid(),
  recipient text not null check (char_length(btrim(recipient)) between 1 and 120),
  idea text not null check (char_length(btrim(idea)) between 1 and 500),
  occasion text not null default '' check (char_length(occasion) <= 120),
  url text not null default '' check (url = '' or (char_length(url) <= 2000 and url ~* '^https?://[^[:space:]/?#]+[^[:space:]]*$')),
  note text not null default '' check (char_length(note) <= 1500),
  foreign key (group_id, owner_id) references public.group_members (group_id, user_id) on delete restrict
);
create index gifts_owner_idx on public.gifts (owner_id);

create trigger gifts_versioned before insert or update on public.gifts
  for each row execute function private.tg_versioned('owner_id');

-- ---------------------------------------------------------------------------
-- Datas especiais anuais (29/02 válido; com ano inicial, o ano precisa ser bissexto)
-- ---------------------------------------------------------------------------
create table public.special_dates (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null default private.current_group_id() references public.groups (id) on delete restrict,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  author_id uuid not null default auth.uid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  day smallint not null,
  month smallint not null check (month between 1 and 12),
  start_year smallint check (start_year between 1900 and 2100),
  foreign key (group_id, author_id) references public.group_members (group_id, user_id) on delete restrict,
  constraint special_dates_valid_day check (
    day >= 1 and day <= case
      when month = 2 then
        case when start_year is null
               or (start_year % 4 = 0 and (start_year % 100 <> 0 or start_year % 400 = 0))
             then 29 else 28 end
      when month in (4, 6, 9, 11) then 30
      else 31
    end
  )
);

create trigger special_dates_versioned before insert or update on public.special_dates
  for each row execute function private.tg_versioned('author_id');

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.profiles enable row level security;
alter table public.places enable row level security;
alter table public.events enable row level security;
alter table public.interests enable row level security;
alter table public.place_seen enable row level security;
alter table public.shopping_items enable row level security;
alter table public.event_comments enable row level security;
alter table public.gifts enable row level security;
alter table public.special_dates enable row level security;

create policy groups_select on public.groups for select to authenticated
  using (id = (select private.current_group_id()));
create policy group_members_select on public.group_members for select to authenticated
  using (group_id = (select private.current_group_id()));

create policy profiles_select on public.profiles for select to authenticated
  using (group_id = (select private.current_group_id()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (user_id = (select auth.uid()) and group_id = (select private.current_group_id()))
  with check (user_id = (select auth.uid()) and group_id = (select private.current_group_id()));

-- Tabelas compartilhadas pelo casal: qualquer membro lê/edita/exclui;
-- autor só pode ser o próprio usuário na criação (imutável depois, via trigger).
create policy places_select on public.places for select to authenticated
  using (group_id = (select private.current_group_id()));
create policy places_insert on public.places for insert to authenticated
  with check (group_id = (select private.current_group_id()) and author_id = (select auth.uid()));
create policy places_update on public.places for update to authenticated
  using (group_id = (select private.current_group_id()))
  with check (group_id = (select private.current_group_id()));
create policy places_delete on public.places for delete to authenticated
  using (group_id = (select private.current_group_id()));

create policy events_select on public.events for select to authenticated
  using (group_id = (select private.current_group_id()));
create policy events_insert on public.events for insert to authenticated
  with check (group_id = (select private.current_group_id()) and author_id = (select auth.uid()));
create policy events_update on public.events for update to authenticated
  using (group_id = (select private.current_group_id()))
  with check (group_id = (select private.current_group_id()));
create policy events_delete on public.events for delete to authenticated
  using (group_id = (select private.current_group_id()));

create policy shopping_items_select on public.shopping_items for select to authenticated
  using (group_id = (select private.current_group_id()));
create policy shopping_items_insert on public.shopping_items for insert to authenticated
  with check (group_id = (select private.current_group_id()) and author_id = (select auth.uid()));
create policy shopping_items_update on public.shopping_items for update to authenticated
  using (group_id = (select private.current_group_id()))
  with check (group_id = (select private.current_group_id()));
create policy shopping_items_delete on public.shopping_items for delete to authenticated
  using (group_id = (select private.current_group_id()));

create policy special_dates_select on public.special_dates for select to authenticated
  using (group_id = (select private.current_group_id()));
create policy special_dates_insert on public.special_dates for insert to authenticated
  with check (group_id = (select private.current_group_id()) and author_id = (select auth.uid()));
create policy special_dates_update on public.special_dates for update to authenticated
  using (group_id = (select private.current_group_id()))
  with check (group_id = (select private.current_group_id()));
create policy special_dates_delete on public.special_dates for delete to authenticated
  using (group_id = (select private.current_group_id()));

-- Conversa: membros leem; só o autor cria em seu nome, edita e exclui.
create policy event_comments_select on public.event_comments for select to authenticated
  using (group_id = (select private.current_group_id()));
create policy event_comments_insert on public.event_comments for insert to authenticated
  with check (group_id = (select private.current_group_id()) and author_id = (select auth.uid()));
create policy event_comments_update on public.event_comments for update to authenticated
  using (group_id = (select private.current_group_id()) and author_id = (select auth.uid()))
  with check (group_id = (select private.current_group_id()) and author_id = (select auth.uid()));
create policy event_comments_delete on public.event_comments for delete to authenticated
  using (group_id = (select private.current_group_id()) and author_id = (select auth.uid()));

-- Interesse/visto: membros leem; cada um só cria/remove as próprias linhas.
create policy interests_select on public.interests for select to authenticated
  using (group_id = (select private.current_group_id()));
create policy interests_insert on public.interests for insert to authenticated
  with check (group_id = (select private.current_group_id()) and user_id = (select auth.uid()));
create policy interests_delete on public.interests for delete to authenticated
  using (group_id = (select private.current_group_id()) and user_id = (select auth.uid()));

create policy place_seen_select on public.place_seen for select to authenticated
  using (group_id = (select private.current_group_id()));
create policy place_seen_insert on public.place_seen for insert to authenticated
  with check (group_id = (select private.current_group_id()) and user_id = (select auth.uid()));
create policy place_seen_delete on public.place_seen for delete to authenticated
  using (group_id = (select private.current_group_id()) and user_id = (select auth.uid()));

-- Presentes: somente o dono, em todas as operações (o parceiro não lê).
create policy gifts_select_own on public.gifts for select to authenticated
  using (owner_id = (select auth.uid()) and group_id = (select private.current_group_id()));
create policy gifts_insert_own on public.gifts for insert to authenticated
  with check (owner_id = (select auth.uid()) and group_id = (select private.current_group_id()));
create policy gifts_update_own on public.gifts for update to authenticated
  using (owner_id = (select auth.uid()) and group_id = (select private.current_group_id()))
  with check (owner_id = (select auth.uid()) and group_id = (select private.current_group_id()));
create policy gifts_delete_own on public.gifts for delete to authenticated
  using (owner_id = (select auth.uid()) and group_id = (select private.current_group_id()));

-- ---------------------------------------------------------------------------
-- Grants mínimos (anon não acessa nada)
-- ---------------------------------------------------------------------------
revoke all on public.groups, public.group_members, public.profiles, public.places, public.events,
  public.interests, public.place_seen, public.shopping_items, public.event_comments,
  public.gifts, public.special_dates
  from public, anon, authenticated;

grant select on public.groups, public.group_members to authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant select, insert, update, delete on public.places, public.events, public.shopping_items,
  public.event_comments, public.gifts, public.special_dates to authenticated;
grant select, insert, delete on public.interests, public.place_seen to authenticated;

grant all on public.groups, public.group_members, public.profiles, public.places, public.events,
  public.interests, public.place_seen, public.shopping_items, public.event_comments,
  public.gifts, public.special_dates
  to service_role;

-- ---------------------------------------------------------------------------
-- Provisionamento administrativo (executar no SQL Editor como postgres; nunca pelo cliente)
-- ---------------------------------------------------------------------------
create or replace function private.admin_provision_couple(
  p_group_name text,
  p_user_a uuid, p_name_a text,
  p_user_b uuid, p_name_b text
) returns uuid language plpgsql set search_path = '' as $$
declare
  g uuid;
begin
  if p_user_a is null or p_user_b is null or p_user_a = p_user_b then
    raise exception 'provision: informe dois usuários distintos';
  end if;
  insert into public.groups (name) values (p_group_name) returning id into g;
  insert into public.group_members (group_id, user_id) values (g, p_user_a), (g, p_user_b);
  insert into public.profiles (user_id, group_id, display_name)
    values (p_user_a, g, p_name_a), (p_user_b, g, p_name_b);
  return g;
end $$;

revoke all on function private.admin_provision_couple(text, uuid, text, uuid, text) from public, anon, authenticated, service_role;
