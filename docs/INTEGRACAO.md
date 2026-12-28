# Integração Supabase (camada de dados)

Arquivos: `src/lib/supabase.ts` (cliente) e `src/lib/api.ts` (operações). Testes: `tests/api.test.ts` usam um **fake isolado do SDK** — provam apenas o formato das requisições e a lógica de reconciliação. **Não** são teste de integração real com Supabase/RLS (etapa 4 do PLANO continua pendente).

## Configuração
- `.env` (nunca versionado): `VITE_SUPABASE_URL=https://<projeto>.supabase.co` e `VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…` (ou a anon JWT legada).
- Validação local: URL só origem `https://<ref>.supabase.co` (sem caminho/query/credenciais/porta); `http://localhost`/`127.0.0.1` só em `import.meta.env.DEV`. Chave `sb_secret_…`, JWT com `role` diferente de `anon` (ex.: `service_role`) são recusadas. A decodificação do JWT só valida configuração; não é autenticação.
- Inválida/ausente ⇒ `supabase === null` e `configurationError` com texto em PT (sem eco da chave). Todas as funções da API lançam `RadarApiError('config')`.
- Auth: `persistSession`, `autoRefreshToken`, `detectSessionInUrl: true`, `flowType: 'pkce'`, `storageKey: 'nosso-radar-auth'`. O único dado em localStorage é a sessão gerida pelo SDK. A API não grava nada no storage do navegador, não registra logs e não tem seed/mocks.
- Todo fetch do SDK (REST, Auth, Storage) tem timeout de 15 s via `AbortSignal.timeout`, combinado com o signal do chamador; headers preservados. `loadSnapshot` tem prazo total de 45 s.
- Redirect de recuperação (App): usar `new URL(import.meta.env.BASE_URL, document.baseURI)`, não `location.origin`.

## Contrato de banco esperado
| Tabela | Escopo usado pela API |
|---|---|
| `group_members(group_id,user_id)` | `.eq('user_id', userId)`; exige exatamente 1 linha |
| `groups(id,name)` | `.eq('id', groupId).single()` |
| `profiles`, `places`, `events`, `interests`, `place_seen`, `shopping_items`, `event_comments`, `special_dates` | `.eq('group_id', groupId)` |
| `gifts` | `.eq('group_id', groupId).eq('owner_id', userId)` além da RLS |

- `version`/`updated_at` incrementados por trigger no servidor (`version = OLD.version + 1`); a API nunca os envia.
- `interests` único `(event_id,user_id)`, `place_seen` único `(place_id,user_id)`: a API faz `upsert(..., {ignoreDuplicates: true})` (ON CONFLICT DO NOTHING) — basta policy INSERT/SELECT/DELETE próprias, sem UPDATE.
- Realtime: publication com as tabelas compartilhadas acima; **sem `gifts`**. INSERT/UPDATE assinados com `group_id=eq.<uuid>`; DELETE não é filtrável no Supabase, então há listener DELETE sem filtro nas mesmas tabelas compartilhadas, que só dispara refetch (payload ignorado). Hoje há um único casal; multi-casal exigirá canal Broadcast privado (Realtime Authorization) em vez de postgres_changes para DELETE.
- Storage: bucket privado `avatars`, caminho `<group_id>/<user_id>/<arquivo>`; o cliente precisa de SELECT em `storage.objects` para o próprio grupo (download autenticado). Upload fica com Edge Function.

## API (`src/lib/api.ts`)
Todas `Promise<void>` salvo indicado; erros sempre `RadarApiError` (`kind`, `code` Postgres opcional, mensagem PT fixa). Mensagem/details/hint do servidor **nunca** são repassados (podem ter SQL, valores, URLs).

- `loadSnapshot(userId): Promise<Snapshot>` — membro único → grupo → todas as tabelas em paralelo, paginadas de 1000 com `count: 'exact'`; termina só quando a contagem bate. Página vazia antes do total ⇒ `inconsistent`; total > 20 000 por tabela ⇒ `limit`. Qualquer erro rejeita tudo (sem snapshot parcial). Linhas de outro grupo ou presente de outro dono ⇒ `inconsistent`.
- `saveEntity(table, values, original, {userId, groupId})`
  - **Criar** (`original` indefinido): payload = campos mutáveis (+ `legacy_id`; `event_id` em itens e comentários, imutável depois); `id` gerado pela API, `group_id` e `author_id`/`owner_id` vindos da identidade (valores do form para esses campos são ignorados). O `id` fica num `WeakMap` pelo **objeto `values`**: reenviar o mesmo objeto após timeout reusa o id. Timeout/erro de rede/`23505` ⇒ busca por id; sucesso só se `version === 1` e campos iguais; ausente ⇒ erro `timeout`/`network` (nunca falso sucesso). Insert sem linha retornada ⇒ erro.
  - **Atualizar**: só `MUTABLE_FIELDS[table]`; `.eq(id).eq(version).eq(group_id)` (+`owner_id` em gifts) `.select().maybeSingle()`. 0 linhas ou timeout ⇒ relê: `version+1` com campos iguais = sucesso (tentativa anterior aplicou); excluído ⇒ `ConflictError('deleted')`; outra versão/campos ⇒ `ConflictError('changed')` com `draft` (cópia do rascunho) e `current`; mesma versão ⇒ `timeout`/`permission`.
  - `events.previous_status/completed_at/completed_by` são do servidor (triggers): lidos no SELECT, nunca enviados.
  - `40001` (serialização) relê antes de decidir; se nada aplicou ⇒ `RadarApiError('conflict')` “tente de novo”.
- `deleteEntity(table, original, identity)` — **3º argumento obrigatório**. Mesmo filtro otimista com `.select('id')`; após 0 linhas/timeout relê: ausente = sucesso; outra versão = `ConflictError`; mesma versão = `permission`.
- `setInterest(eventId, interested, identity)` / `markSeen(placeId, identity)` — linha própria; quando o servidor não devolve linha, confere o estado final por SELECT.
- `subscribeChanges(groupId, onChange, onStatus?) => unsubscribe` — canal único; INSERT/UPDATE filtrados por `group_id=eq.<uuid>` (uuid validado) e DELETE sem filtro; `onChange` com debounce 250 ms; `onStatus('subscribed'|'error'|'closed')` (App mostra estado degradado; sem polling).
- `watchRefreshTriggers(onRefresh) => stop` — focus/online/visibilitychange para refetch (gifts e reconexão).
- `readAvatar(profile): Promise<string | null>` — valida prefixo `<group_id>/<user_id>/` e nome seguro, baixa do bucket privado, ≤ 1 MB (limite do bucket), tipo pelos bytes (JPEG/PNG/WebP; SVG/HTML recusados) ⇒ `blob:` URL. **Chamador revoga** (`URL.revokeObjectURL`). Caminho/conteúdo inválido ⇒ `null`; erro de rede ⇒ lança.

## Responsabilidades do App
- Descartar respostas de sessão antiga (epoch/logout) e de requisições superadas.
- Manter formulário aberto em erro; em `ConflictError` mostrar `current` e preservar `draft`.
- Reenviar criação com o **mesmo objeto `values`** para idempotência; um formulário novo deve gerar um objeto novo.
- Em `kind: 'auth'` levar ao login.
