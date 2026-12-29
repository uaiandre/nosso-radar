-- UX 29/12: tipos de lugar Multiuso/Hospedagem e seleção de lembretes Mercado para uma ida.
-- Sem reclassificação ou atualização em massa de registros existentes; acrescenta tipos/coluna
-- e remove três checks que vinculavam metadados ao tipo do lugar (domínios preservados).
-- Aplicar ANTES do frontend novo, somente em etapa autorizada. BEGIN/COMMIT explícitos para
-- execução manual atômica no SQL Editor (tudo ou nada).

begin;

-- ---------------------------------------------------------------------------
-- Lugares: novos tipos, mantendo todos os anteriores
-- ---------------------------------------------------------------------------
-- Superconjunto do check anterior: linhas existentes continuam válidas.
alter table public.places drop constraint places_type_check;
alter table public.places add constraint places_type_check check (type in (
  'casa','restaurante','cafe','bar','mercado','loja','parque','cinema','teatro','academia','museu','saude','servico','outro',
  'multiuso','hospedagem'
));

-- Uma mudanca de tipo (ex.: restaurante -> multiuso) nao deve apagar culinaria,
-- opcao vegana e preco manual ja registrados. Os checks de dominio/intervalo
-- das colunas continuam valendo; estes tres checks antigos so limitavam o tipo.
-- Os metadados ficam ocultos quando nao se aplicam, mas voltam se o tipo mudar.
alter table public.places drop constraint places_cuisine_only_food;
alter table public.places drop constraint places_vegan_only_food;
alter table public.places drop constraint places_cost_only_price_types;

-- ---------------------------------------------------------------------------
-- Compras: lembrete avulso de Mercado selecionado para uma ida (mesmo registro, sem cópia)
-- ---------------------------------------------------------------------------
-- trip_event_id é mutável (selecionar/soltar). author_id, event_id e legacy_id seguem
-- imutáveis pelo tg_versioned existente. Apagar a ida solta a seleção sem apagar o lembrete;
-- a ação da FK passa pelo tg_versioned (version incrementa) e não revalida (vira null).
alter table public.shopping_items add column trip_event_id uuid;
alter table public.shopping_items
  add constraint shopping_items_trip_event_fk
    foreign key (trip_event_id, group_id) references public.events (id, group_id) on delete set null (trip_event_id),
  add constraint shopping_items_trip_only_loose_mercado
    check (trip_event_id is null or (event_id is null and category = 'mercado'));
create index shopping_items_trip_event_idx on public.shopping_items (trip_event_id) where trip_event_id is not null;

-- Novo vínculo (insert ou troca de ida) exige ida Mercado ativa com lista no mesmo grupo.
-- Manter o vínculo existente não revalida: concluir/arquivar/desligar a lista preserva o
-- histórico, e soltar (null) é sempre permitido.
-- FOR SHARE bloqueia update concorrente do evento (kind/status/archived/has_list) até o
-- commit; a FK sozinha usa FOR KEY SHARE, que não conflita com esses updates.
create or replace function private.tg_shopping_items_trip_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  ev record;
begin
  if new.trip_event_id is null
     or (tg_op = 'UPDATE' and new.trip_event_id is not distinct from old.trip_event_id) then
    return new;
  end if;
  select e.kind, e.has_list, e.archived, e.status into ev
    from public.events e
   where e.id = new.trip_event_id and e.group_id = new.group_id
     for share;
  if not found then
    raise exception 'invalid_trip: ida não encontrada neste grupo' using errcode = '23503';
  end if;
  if ev.kind <> 'mercado' or not ev.has_list or ev.archived or ev.status = 'Fizemos' then
    raise exception 'invalid_trip: selecione uma ida Mercado ativa com lista' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger shopping_items_trip_guard before insert or update of trip_event_id on public.shopping_items
  for each row execute function private.tg_shopping_items_trip_guard();

-- Escolha segura: trocar o kind de uma ida Mercado com lembretes selecionados é recusado
-- (nada é solto ou alterado em silêncio). Solte as seleções e depois mude o tipo.
-- O update do evento já segura a linha; um vínculo concorrente espera no FOR SHARE acima e
-- então enxerga o kind novo (READ COMMITTED) ou recebe 40001 (REPEATABLE READ+).
create or replace function private.tg_events_trip_kind_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.shopping_items s
     where s.trip_event_id = old.id and s.group_id = old.group_id
  ) then
    raise exception 'trip_in_use: solte os lembretes selecionados antes de mudar o tipo da ida Mercado'
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger events_c_trip_kind_guard before update of kind on public.events
  for each row when (old.kind = 'mercado' and new.kind is distinct from 'mercado')
  execute function private.tg_events_trip_kind_guard();

revoke all on function private.tg_shopping_items_trip_guard() from public, anon;
revoke all on function private.tg_events_trip_kind_guard() from public, anon;

commit;
