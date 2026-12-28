-- Importação única dos lugares do protótipo preservando o autor original.
-- Só membros autenticados do próprio grupo; nunca altera registros existentes:
-- legacy_id já presente com conteúdo idêntico é contado como skipped, divergente aborta tudo.

create or replace function public.import_legacy_places(p_group_id uuid, p_places jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  required_keys constant text[] := array['legacy_id','author_id','title','type','description','categories',
                                         'cuisine','vegan','address','lat','lng','cost','cost_kind'];
  optional_keys constant text[] := array['id'];
  string_keys constant text[] := array['author_id','title','type','description','cuisine','vegan','address','cost_kind'];
  nullable_number_keys constant text[] := array['lat','lng','cost'];
  el jsonb;
  k text;
  n int := 0;
  v_id uuid;
  v_legacy int;
  v_author uuid;
  v_categories text[];
  v_cost numeric(12,2);
  existing public.places%rowtype;
  imported int := 0;
  skipped int := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_group_id is null or p_group_id is distinct from private.current_group_id() then
    raise exception 'forbidden: grupo não pertence ao usuário' using errcode = '42501';
  end if;
  if jsonb_typeof(p_places) is distinct from 'array'
     or jsonb_array_length(p_places) not between 0 and 1000 then
    raise exception 'invalid_payload: p_places precisa ser array com 0 a 1000 lugares' using errcode = '22023';
  end if;
  if (select count(distinct e ->> 'legacy_id') from jsonb_array_elements(p_places) e) <> jsonb_array_length(p_places) then
    raise exception 'invalid_payload: legacy_id repetido no lote' using errcode = '22023';
  end if;

  for el in select value from jsonb_array_elements(p_places) loop
    n := n + 1;
    if jsonb_typeof(el) <> 'object' then
      raise exception 'invalid_payload[%]: item precisa ser objeto', n using errcode = '22023';
    end if;
    for k in select jsonb_object_keys(el) loop
      if not (k = any (required_keys || optional_keys)) then
        raise exception 'invalid_payload[%]: campo desconhecido %', n, left(k, 40) using errcode = '22023';
      end if;
    end loop;
    foreach k in array required_keys loop
      if not el ? k then
        raise exception 'invalid_payload[%]: campo obrigatório %', n, k using errcode = '22023';
      end if;
    end loop;
    foreach k in array string_keys loop
      if jsonb_typeof(el -> k) <> 'string' then
        raise exception 'invalid_payload[%]: % precisa ser texto', n, k using errcode = '22023';
      end if;
    end loop;
    foreach k in array nullable_number_keys loop
      if jsonb_typeof(el -> k) not in ('number', 'null') then
        raise exception 'invalid_payload[%]: % precisa ser número ou null', n, k using errcode = '22023';
      end if;
    end loop;
    if jsonb_typeof(el -> 'legacy_id') <> 'number'
       or (el ->> 'legacy_id')::numeric <> trunc((el ->> 'legacy_id')::numeric)
       or (el ->> 'legacy_id')::numeric not between 1 and 2147483647 then
      raise exception 'invalid_payload[%]: legacy_id precisa ser inteiro positivo', n using errcode = '22023';
    end if;
    if jsonb_typeof(el -> 'categories') <> 'array'
       or exists (select 1 from jsonb_array_elements(el -> 'categories') c where jsonb_typeof(c) <> 'string') then
      raise exception 'invalid_payload[%]: categories precisa ser lista de textos', n using errcode = '22023';
    end if;
    if el ? 'id' and (jsonb_typeof(el -> 'id') <> 'string'
       or (el ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      raise exception 'invalid_payload[%]: id precisa ser UUID', n using errcode = '22023';
    end if;
    if (el ->> 'author_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not exists (select 1 from public.group_members m
                      where m.group_id = p_group_id and m.user_id = (el ->> 'author_id')::uuid) then
      raise exception 'invalid_payload[%]: author_id não é membro do grupo', n using errcode = '22023';
    end if;

    v_legacy := (el ->> 'legacy_id')::int;
    v_author := (el ->> 'author_id')::uuid;
    v_categories := array(select jsonb_array_elements_text(el -> 'categories'));
    v_cost := (el ->> 'cost')::numeric(12,2);
    v_id := coalesce((el ->> 'id')::uuid, gen_random_uuid());

    select * into existing from public.places p where p.group_id = p_group_id and p.legacy_id = v_legacy;
    if found then
      if existing.author_id = v_author
         and existing.title = el ->> 'title'
         and existing.type = el ->> 'type'
         and existing.description = el ->> 'description'
         and existing.categories = v_categories
         and existing.cuisine = el ->> 'cuisine'
         and existing.vegan = el ->> 'vegan'
         and existing.address = el ->> 'address'
         and existing.lat is not distinct from (el ->> 'lat')::double precision
         and existing.lng is not distinct from (el ->> 'lng')::double precision
         and existing.cost is not distinct from v_cost
         and existing.cost_kind = el ->> 'cost_kind'
         and (not el ? 'id' or existing.id = v_id) then
        skipped := skipped + 1;
        continue;
      end if;
      raise exception 'legacy_conflict[%]: legacy_id % já existe com conteúdo diferente', n, v_legacy
        using errcode = '23505';
    end if;

    insert into public.places (id, group_id, author_id, legacy_id, title, type, description, categories,
                               cuisine, vegan, address, lat, lng, cost, cost_kind)
    values (v_id, p_group_id, v_author, v_legacy, el ->> 'title', el ->> 'type', el ->> 'description',
            v_categories, el ->> 'cuisine', el ->> 'vegan', el ->> 'address',
            (el ->> 'lat')::double precision, (el ->> 'lng')::double precision, v_cost, el ->> 'cost_kind');
    imported := imported + 1;
  end loop;

  return jsonb_build_object('imported', imported, 'skipped', skipped);
end $$;

revoke all on function public.import_legacy_places(uuid, jsonb) from public, anon;
grant execute on function public.import_legacy_places(uuid, jsonb) to authenticated;
