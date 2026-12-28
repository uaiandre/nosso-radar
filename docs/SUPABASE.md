# Supabase — banco, RLS e contrato SQL

Contrato de dados: `src/lib/types.ts` (nomes e campos exatos). Migrações em `supabase/migrations/`, aplicar em ordem:

| Arquivo | Conteúdo |
|---|---|
| `20261228120000_core_schema.sql` | schema `private`, tabelas, triggers, RLS, grants, `private.admin_provision_couple` |
| `20261228120100_import_legacy_places.sql` | RPC `public.import_legacy_places` |
| `20261228120200_storage_avatars.sql` | bucket privado `avatars`, policy de leitura, RPC `public.set_avatar_path` (só service_role) |
| `20261228120300_realtime.sql` | publicação `supabase_realtime` (sem `gifts`) |

Nenhuma migração carrega dados reais. Nada foi aplicado em projeto real por esta etapa.

## Configuração do projeto
- API → Exposed schemas: apenas `public` (e `graphql_public` se quiser). **Nunca expor `private`.**
- Auth: desabilitar cadastro aberto (Sign-ups off); criar as duas contas pelo painel (convite).
- A chave `service_role` fica só nos segredos da Edge Function, nunca no cliente/repositório.

## Provisionar o casal (SQL Editor, como `postgres`)
Substituir os placeholders pelos UUIDs de Authentication → Users. Não commitar valores reais.

```sql
select private.admin_provision_couple(
  '<NOME_DO_GRUPO>',
  '<UUID_USUARIO_1>'::uuid, '<NOME_EXIBICAO_1>',
  '<UUID_USUARIO_2>'::uuid, '<NOME_EXIBICAO_2>'
);
```
Cria 1 grupo, 2 memberships e 2 perfis. Limites: no máximo 2 membros por grupo; cada usuário em no máximo 1 grupo. Clientes não criam grupos, memberships nem perfis (sem grants).

**Revogar acesso:** `delete from public.group_members where user_id = '<UUID>';` — a partir daí o mesmo JWT não lê nem escreve nada (testado). Se o usuário tiver linhas próprias (autor/dono), a FK `restrict` bloqueia (23001): decidir antes o destino desses dados (ou só bloquear o login no Auth).

## Regras por tabela
Todas: RLS ligada; `anon` sem nenhum privilégio; `authenticated` só o abaixo; `service_role` tudo.

| Tabela | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| groups, group_members | membros do grupo | — | — | — |
| profiles | membros do grupo | — | só o próprio, **só `display_name`** (grant de coluna) | — |
| places, events, shopping_items, special_dates | membros | membro, autor = `auth.uid()` | membros | membros |
| event_comments | membros | membro, autor = `auth.uid()` | só o autor | só o autor |
| interests, place_seen | membros | só a própria linha | — | só a própria linha |
| gifts | **só o dono** | só o dono | só o dono | só o dono |

As policies usam `private.current_group_id()` (security definer, `search_path=''`, sem recursão de RLS), executável só por `authenticated`/`service_role`.

### Defaults e campos do servidor
- `id`: UUID do cliente aceito (default `gen_random_uuid()`).
- `group_id` default `private.current_group_id()`; `author_id`/`owner_id`/`user_id` default `auth.uid()`. Valor diferente → RLS `42501`.
- `version`, `created_at`, `updated_at` sempre do servidor (insert: version=1).

### Concorrência otimista
`update(vals).eq('id', id).eq('version', v).select().single()`:
- versão antiga → 0 linhas (PostgREST `PGRST116`) = conflito; preservar rascunho.
- se o payload trouxer `version` diferente da atual → `40001 version_conflict`.
- o trigger faz `version = old.version + 1`, `updated_at = now()`.

### Imutáveis (erro `42501 immutable`)
`id`, `group_id`, `author_id`/`owner_id`, `legacy_id`, `shopping_items.event_id`, `event_comments.event_id`. `created_at` é preservado silenciosamente. `events.place_id` é editável (sempre do mesmo grupo).

### Eventos: status
- `completed_at`, `completed_by`, `previous_status`: valores do cliente são ignorados.
- Ideia/Combinado → Fizemos: `previous_status` = status anterior, `completed_at = now()`, `completed_by = auth.uid()`.
- Reabrir (Fizemos → Ideia/Combinado, o cliente escolhe; sugerido `previous_status`): mantém `completed_at/by` e `previous_status` como histórico da última conclusão. Evento ativo = `status`, não `completed_at`.
- Insert já em Fizemos: `completed_by` = autor, `previous_status = null`.

### Validações
- Mesmo grupo garantido por FKs compostas `(ref_id, group_id)`: evento→lugar, item/comentário/interesse→evento, visto→lugar; `expected_for`, `completed_by` e autores → `group_members`.
- `person_costs`: `null` ou objeto `{<uuid de membro>: number ≥ 0 | null}` (máx. 2 chaves). `niche`: objeto, chaves `^[a-z]{1,20}$`, valores texto ≤ 300, máx. 12.
- `date` `YYYY-MM-DD`; `time` texto `HH:MM` e exige `date`.
- places: `type` ∈ casa, restaurante, cafe, bar, mercado, loja, parque, cinema, teatro, academia, museu, saude, servico, outro; `cuisine` ∈ '', brasileira, arabe, italiana, japonesa, mexicana, indiana, chinesa, coreana, variada, outra, e só em restaurante/cafe/bar; `vegan` ≠ unknown só em restaurante/cafe/bar/mercado; `cost` só em restaurante/cafe/bar, 0..9 999 999 999,99; `lat`/`lng` nulos juntos, faixas válidas; categorias sem vazias/repetidas.
- gifts: `recipient` e `idea` obrigatórios; `url` vazio ou `http(s)://` sem espaços.
- special_dates: dia/mês reais; 29/02 aceito sem ano; com `start_year` (1900–2100) só se bissexto. Exibir 29/02 em 28/02 nos anos não bissextos (regra da UI).
- Códigos: violação de regra `23514`, referência inválida/de outro grupo `23503`.

### Exclusões
- Apagar lugar → `events.place_id = null` atômico pela FK (eventos permanecem com grupo, autor, status e conclusão; `version` +1, então rascunho aberto do evento recebe conflito). Concluir evento nunca toca no lugar. Requer Postgres 15+ (`on delete set null (col)`).
- Apagar evento → remove itens da lista, comentários e interesses dele.

## RPC `import_legacy_places(p_group_id uuid, p_places jsonb) → {imported, skipped}`
Security definer, só `authenticated` membro de `p_group_id` (= grupo atual). Array de 0 a 1000 objetos (vazio retorna imported=0, skipped=0) com exatamente as chaves `legacy_id, author_id, title, type, description, categories, cuisine, vegan, address, lat, lng, cost, cost_kind` (opcional `id` UUID; qualquer outra → `22023`). Tipos JSON estritos; `author_id` precisa ser membro; `legacy_id` inteiro positivo, sem repetição no lote. O app envia só IDs ausentes na prévia para preservar edições posteriores. Se um ID já aparecer no banco entre prévia e envio: conteúdo idêntico → `skipped`; divergente → aborta o lote todo (`23505 legacy_conflict`). Todas as constraints da tabela valem. Nunca altera registros existentes. Preserva o autor original sem relaxar a regra normal de autor.

## Avatares
- Bucket `avatars` privado, 1 MiB, `image/webp|png|jpeg`. Caminho `<group_id>/<user_id>/<nome>.(webp|png|jpg|jpeg)`, nome `[A-Za-z0-9_-]{1,64}`.
- Leitura: membros do grupo (policy SELECT em `storage.objects`); o cliente faz download autenticado e usa URL de objeto local temporária.
- Nenhuma policy de escrita para clientes: upload/remoção só pela Edge Function com `service_role`, que atualiza `profiles.avatar_path` (update direto com lock otimista ou `rpc('set_avatar_path', {p_user_id, p_path})`, EXECUTE só `service_role`). Check em `profiles` exige prefixo `<group_id>/<user_id>/` do próprio perfil.

## Realtime
Publicadas: profiles, places, events, interests, place_seen, shopping_items, event_comments, special_dates. Replica identity padrão (DELETE carrega só a PK). **`gifts` fora**: o Realtime não aplica RLS a DELETE; o cliente recarrega presentes no foco e após mutações próprias. Limitação conhecida: DELETE das tabelas publicadas pode entregar a PK (UUIDs) a qualquer assinante autenticado; sem cadastro aberto, só as duas contas existem.

## Testes locais (PGlite)
```
node supabase/tests/rls.test.mjs
```
Postgres real (PGlite 0.6.4 / PostgreSQL 19 em WASM) com ambiente Supabase **simulado** (`supabase/tests/supabase_mocks.sql`: papéis anon/authenticated/service_role, `auth.uid()` pelas claims JWT via `set_config`, `auth.users`, `storage.buckets/objects`, publicação). As consultas rodam com `set local role authenticated|anon|service_role`, sem bypass de RLS. Dois grupos sintéticos (+ terceiro autenticado sem grupo e um grupo para revogação). **Não é integração Supabase real**: PostgREST, GoTrue, Storage API, Realtime e Edge Functions não são exercitados; a etapa 4 do plano continua obrigatória.
