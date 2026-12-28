# Avatar privado e importação de lugares antigos

## Status (28/12/2026)

| Parte | O que foi validado localmente | Ainda depende do projeto Supabase real |
|---|---|---|
| `src/lib/legacy.ts` (parser só de lugares) | `tests/legacy.test.ts`: 45 testes vitest com backups **sintéticos** | Gravação pela RPC `import_legacy_places` |
| `src/components/ProfilePanel.tsx` | `tsc` e `vite build` | Salvar nome e enviar/remover foto; ainda sem teste de navegador |
| `supabase/functions/avatar/index.ts` | `deno check` (Deno 2.9.10) sem erros. Função **real** executada no Deno 2.9.10 contra um Supabase **simulado** (auth/rest/storage): 20/20 casos. Núcleo de imagem também no Bun: 24/24 casos mais EXIF real | Edge Runtime real, deploy, gateway `verify_jwt`, Auth/RLS/Storage reais, limites de CPU/memória da plataforma |

**Não validado:**
- Deploy e execução no **Supabase Edge Runtime**. O WASM foi resolvido e carregado no Deno local, mas não no empacotamento da plataforma.
- Comportamento real do gateway (`verify_jwt`, preflight `OPTIONS`), `auth.getUser` contra o Auth real, RLS, Storage e a corrida entre dois aparelhos com dados reais.

Esses testes só podem ser feitos no projeto do usuário com as duas contas (PLANO.md, etapa 4). Não declarar concluído com mocks.

### Evidência local (scripts fora do repositório)
- `~/.aki/tmp/deno/e2e.ts` (fora do repositório): importa o `index.ts` real e sobe um mock em `127.0.0.1:54321`. Cobre:
  - sem Origin, origem fora da lista e `*` na env → 403;
  - OPTIONS → 204 com origem exata; GET → 405;
  - sem token ou token recusado pelo `getUser` → 401; sem perfil → 403;
  - campo extra → 400; SVG → 415; 3001 px → 422; mais de 5 MiB → 413;
  - upload vira WebP 512×512 em `<grupo>/<uid>/<uuid>.webp`, sem URL na resposta;
  - troca apaga a foto anterior; conflito → 409 sem órfão; bucket público recusado;
  - delete limpa perfil e objeto, e é idempotente;
  - um JPEG de 2900×3000 decodificou dentro do teto de 128 MiB.
- `~/.aki/tmp/magick-test/run.ts` (fora do repositório) e `exif.ts`: núcleo de imagem no Bun. Removeu EXIF real (com texto GPS) e comentário.
- O Deno usado é o binário do pacote npm `deno`, numa pasta temporária, com `DENO_DIR` próprio. Nada foi instalado de forma global.

## Edge Function `avatar`

Arquivo: `supabase/functions/avatar/index.ts`. Recebe `POST` multipart com:
- `action=upload` + `file` (JPEG/PNG/WebP, até 5 MiB), ou
- `action=delete` (sem arquivo).

Qualquer outro campo é recusado. A resposta é `{ ok: true, avatar_path }` ou `{ error: <código> }` e nunca traz URL assinada ou pública. A leitura é feita pelo app com download autenticado.

Fluxo:
1. **CORS:** só origens exatas de `ALLOWED_ORIGINS` (lista separada por vírgula, `https://...` ou `http://127.0.0.1|localhost` para desenvolvimento; `*` e outros valores são ignorados). Sem `Origin`, ou com origem fora da lista → 403 sem cabeçalhos CORS. Métodos: `POST`, `OPTIONS`. Os cabeçalhos permitidos vêm de `npm:@supabase/supabase-js@2.121.0/cors`, como recomenda a documentação de CORS da Supabase.
2. **Autenticação:** o gateway roda com `verify_jwt = true` (`supabase/config.toml`). Mesmo assim, o handler sempre chama `auth.getUser(token)`. A documentação "Authorization headers" da Supabase diz que o gateway, por compatibilidade, também aceita chaves publishable/secret no `Authorization`; essas não são usuários e o `getUser` as recusa (401). O JWT nunca é decodificado localmente para ganhar confiança.
3. **Perfil:** lido com o client do **próprio usuário** (chave publishable/anon + token), então a RLS vale. Daí saem `group_id` e o `avatar_path` atual. O corpo só é lido depois da autenticação, com limite de bytes.
4. **Imagem:**
   - magic bytes;
   - dimensões lidas do cabeçalho antes de decodificar: até **3000 px por lado e 9 MP**; animação recusada;
   - `ResourceLimits` do ImageMagick com os mesmos limites e **128 MiB** em `memory`/`maxMemoryRequest`;
   - decoder **forçado** ao formato detectado, então SVG/MVG etc. nunca são interpretados;
   - `autoOrient`, corte central quadrado, no máximo 512 px, `strip()` (remove EXIF/GPS/comentários), WebP q82 de até 1 MiB.
5. **Gravação (chave secreta, só no env do Edge):**
   - Envia para `avatars/<group_id>/<user_id>/<uuid>.webp` com `upsert: false`.
   - Faz `update profiles set avatar_path` filtrado por `user_id`, `group_id` **e** `avatar_path` = valor lido (`.is(null)` quando vazio).
   - Se 0 linhas mudarem, remove o arquivo novo e responde `409 conflict`.
   - A foto anterior só é apagada **depois** do update, e só se estiver sob o prefixo do próprio usuário. Se apagar falhar, o órfão é registrado no log sem dados pessoais.
6. Antes do upload, a função confere que o bucket `avatars` é privado; se não for, recusa.

Erros devolvidos (sem detalhes internos): `origin_not_allowed`, `method_not_allowed`, `unauthorized`, `forbidden`, `payload_too_large`, `invalid_request`, `unsupported_image`, `image_dimensions`, `conflict`, `server_error`.

### WASM (`@imagemagick/magick-wasm@0.0.47`)
- **Carregamento:** `Deno.readFile(new URL(import.meta.resolve('npm:@imagemagick/magick-wasm@0.0.47/magick.wasm')))`. Usa o export `./magick.wasm` do pacote, sem download em runtime.
- **Pacote conferido:** o `package.json` da 0.0.47 declara `"./magick.wasm": "./dist/x86/magick.wasm"` (há também `./x64/magick.wasm`). O arquivo existe: 15.647.232 bytes, sha256 começando em `c4a8388424d5cd49`. Foi conferido no cache npm do Deno local e, pelo lead, no cache do Bun.
- **No Deno 2.9.10 local:** `import.meta.resolve` devolveu `file:///…/magick-wasm/0.0.47/dist/x86/magick.wasm` e `initializeImageMagick` funcionou.
- **No Edge Runtime:** não verificado se o empacotamento inclui o `.wasm` e resolve o mesmo caminho. Se falhar, o init lança erro e a função responde `server_error`; o upload fica indisponível, sem risco de aceitar imagem não validada.

### Contrato com o banco (migrações existentes)
- Bucket `avatars` privado, 1 MiB, webp/png/jpeg; clientes sem policy de escrita.
- `profiles.avatar_path` só é gravado pela chave secreta/service_role; o cliente tem apenas `grant update (display_name)`.
- O check `profiles_avatar_path_shape` aceita `<group>/<uid>/<uuid>.webp`.

### Variáveis
- **Injetadas pelo Supabase** (lista em https://supabase.com/docs/guides/functions/secrets): `SUPABASE_URL` e as chaves. Ordem de busca:
  1. chave `default` de `SUPABASE_PUBLISHABLE_KEYS`/`SUPABASE_SECRET_KEYS` (JSON, chaves novas);
  2. `SUPABASE_PUBLISHABLE_KEY`/`SUPABASE_SECRET_KEY` (nomes no singular, usados pela CLI local);
  3. `SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY` (antigas).

  As três formas passaram no teste local com mock (20/20 cada). Antes do deploy, confirme no painel quais variáveis o projeto injeta; se faltar todas, a função responde `server_error`. Nenhuma chave vai para o cliente nem para o repositório.
- **Definir:** secret `ALLOWED_ORIGINS` (ex.: `http://127.0.0.1:5173,https://<site-final>`). Secrets não podem começar com `SUPABASE_`.

### Configuração e deploy (quando houver projeto)
- `supabase/config.toml`: `[functions.avatar] verify_jwt = true`, `entrypoint = ./functions/avatar/index.ts`. Não usar `--no-verify-jwt`: a função só é chamada por usuários logados via `functions.invoke`.
- Deploy: `npx supabase functions deploy avatar --project-ref <REF>` (ver `docs/CONFIGURAR-SUPABASE.md`, seção 7).

### Checklist de validação real (etapa 4)
1. Primeira chamada após o deploy: upload pequeno → 200. Se vier `server_error`, ver o log da função (provável falha no init do WASM).
2. `OPTIONS` e `POST` de origem fora da lista → 403. Origem permitida → CORS correto.
3. Sem token, token inválido, `Authorization: Bearer <chave publishable>` ou conta sem perfil → 401/403.
4. Enviar JPEG com EXIF/GPS. Baixar o objeto: WebP ≤ 512 px, sem EXIF.
5. `.svg` renomeado, imagem > 3000 px ou > 9 MP, mais de 5 MiB → recusados.
6. Dois uploads simultâneos do mesmo usuário: um 200, outro 409, sem órfão no bucket.
7. Trocar a foto apaga a anterior; remover zera `avatar_path` e apaga o objeto.
8. A outra conta do casal lê a foto via download autenticado; anônimo e terceiro não leem.

## Cliente (`ProfilePanel`)
- Nome: `profiles.update({ display_name }).eq('user_id', userId).select().single()`. Até 60 caracteres, sem caracteres de controle. O rascunho não é sobrescrito por mudanças remotas; o nome salvo aparece ao lado.
- Foto: arquivo de até 5 MiB, tipo pelos bytes. Prévia em canvas com zoom e deslocamento horizontal/vertical. Exporta 512×512 WebP (JPEG se o navegador não gerar WebP) e envia via `functions.invoke('avatar', { body: FormData })`. Object URLs são revogados ao trocar, cancelar, enviar e desmontar. O recorte no cliente é só conveniência; a validação que vale é a do servidor.

## Importação de lugares antigos (`src/lib/legacy.ts`)
- `parseLegacyPlaces(text, profiles, groupId, authorMap?)` devolve linhas prontas para `rpc('import_legacy_places', { p_group_id, p_places })`, com exatamente: `legacy_id, author_id, title, type, description, categories, cuisine, vegan, address, lat, lng, cost, cost_kind`. Sem `id`/`group_id`. `inspectLegacyBackup` devolve também avisos, contagem por autor e quantos têm coordenadas (sem expor as coordenadas).
- Validação espelha `design/revisao-08/storage.js`: envelope `schema 1` ou formato bruto, campos exatos, tipos e culinárias da lista antiga **sem reclassificar**, `cuisine`/`vegan` ausentes viram `''`/`'unknown'`, coordenadas preservadas exatamente, limite de 8 MB e 1000 lugares, e caracteres de controle recusados.
- Backup com eventos ou itens **não vazios** é recusado inteiro, para não haver perda silenciosa. Fotos de perfil e marcações "já vimos" são descartadas com aviso.
- Autoria: `André`/`Laura` são mapeados para perfis do grupo pelo nome (sem acento/caixa) ou por `authorMap` escolhido pelo usuário. Perfil ambíguo, de outro grupo ou duplicado → erro. A UI deve mostrar o mapeamento para o usuário confirmar antes de enviar.
- O módulo não tem rede nem gravação. Duplicidade de `legacy_id` é tratada pela RPC (`skipped`) e pela prévia.
- Testes usam apenas dados sintéticos; nenhum backup real foi lido.
