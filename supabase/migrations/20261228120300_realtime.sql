-- Realtime apenas para tabelas compartilhadas. gifts fica FORA da publicação:
-- eventos DELETE do Realtime não passam por RLS e vazariam metadados/IDs do dono.
-- Replica identity padrão (PK): DELETE carrega só a chave, nunca a linha inteira.

do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'publication supabase_realtime ausente; realtime não configurado';
    return;
  end if;
  foreach t in array array['profiles','places','events','interests','place_seen',
                           'shopping_items','event_comments','special_dates'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
