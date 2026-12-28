# Configurar o Supabase do Nosso Radar

> **Status (28/12/2026):** usuário informou projeto criado, quatro scripts aplicados e duas contas provisionadas no mesmo grupo. URL e chave pública recebidas e configuradas localmente; build passou e acesso sem login a places/gifts/profiles foi negado pelo serviço real. Login entre contas, RLS A/B/terceiro, recuperação/SMTP, avatar e publicação ainda não foram validados. Não use como "pronto" antes da etapa de testes reais (seção 9).

Este guia é feito para seguir **pelo navegador**, sem precisar de linha de comando, exceto na seção 7 (função de avatar), que usa a CLI do Supabase via `npx` e precisa ser concluída antes do aceite de uso completo.

## O que você vai precisar me passar no final

Só duas informações, ambas **públicas por natureza**:

1. **Project URL** (algo como `https://xxxxxxxx.supabase.co`)
2. **Publishable key** (começa com `sb_publishable_…`)

**Nunca** envie no chat: senhas, a *secret key* (`sb_secret_…`), a chave `service_role`, a senha do banco ou links de convite/recuperação.

---

## 1. Criar um projeto novo e separado

1. Entre em <https://supabase.com/dashboard> e clique em **New project**.
2. Crie um projeto **novo, só para o Nosso Radar**. Você informou que não há outro projeto ativo na conta. As migrações devem ser aplicadas neste projeto vazio, sem se misturar com outros dados.
3. Região: a mais próxima (ex.: São Paulo, se disponível).
4. Guarde a senha do banco num gerenciador de senhas. Ela não é usada pelo app e não deve ir para o chat.

**Custo:** não confirmei limites nem preço do plano gratuito para este projeto. Confira a página de preços do Supabase antes de criar; limites e valores podem mudar, projetos gratuitos podem ser pausados por inatividade, e nenhuma cobrança deve ser ativada sem decisão consciente.

## 2. Aplicar as 4 migrações, em ordem

No painel do projeto, abra **SQL Editor → New query**. Para cada arquivo abaixo, nesta ordem:
abra o arquivo no Bloco de Notas, copie **todo** o conteúdo, cole no editor e clique em **Run**. Só passe para o próximo se aparecer sucesso.

| Ordem | Arquivo (em `app\supabase\migrations\`) | O que faz |
|---|---|---|
| 1 | `20261228120000_core_schema.sql` | Tabelas, regras de acesso (RLS), permissões mínimas e a função administrativa `private.admin_provision_couple` |
| 2 | `20261228120100_import_legacy_places.sql` | Função `public.import_legacy_places`, usada só na importação dos lugares do protótipo (seção 8) |
| 3 | `20261228120200_storage_avatars.sql` | Bucket **privado** `avatars` (1 MB, webp/png/jpeg), leitura só por membros do casal; escrita apenas pela função de avatar |
| 4 | `20261228120300_realtime.sql` | Atualização em tempo real para tabelas compartilhadas. **Presentes ficam de fora de propósito** (evita vazar dados privados) |

Se der erro em qualquer passo: **pare**, copie a mensagem de erro (sem dados pessoais) e me envie. Não tente "consertar" editando o SQL.

Nenhuma migração contém dados reais: sem datas especiais, aniversários, nomes ou lugares embutidos.

## 3. Autenticação: sem cadastro público

1. Vá em **Authentication → Sign In / Providers** (o nome do menu pode variar um pouco).
2. Deixe o provedor **Email** ativo.
3. **Desative "Allow new users to sign up"** (permitir novos cadastros). O app não tem tela de cadastro; só as duas contas criadas por você existirão.
4. Em **Authentication → URL Configuration**:
   - **Site URL**: por enquanto `http://127.0.0.1:5173/` (testes locais). Quando houver endereço publicado, troque por ele.
   - **Redirect URLs**: adicione `http://127.0.0.1:5173/` e, depois, o endereço publicado. Sem isso, links de convite e de recuperação de senha não voltam ao app.

## 4. E-mail (SMTP) e criação das duas contas

### 4.1 Antes de tudo: o e-mail precisa funcionar de verdade

O envio de e-mail padrão do Supabase pode ser restrito a endereços de membros da organização no painel e tem limite baixo de mensagens. **Não presuma que a segunda pessoa vai receber convite ou e-mail de recuperação** com o envio padrão.

Para convites e "Esqueci a senha" funcionarem para as duas pessoas, configure um **SMTP real** em **Authentication → Emails → SMTP Settings** (um serviço de e-mail transacional ou o SMTP de um provedor que você já usa). As credenciais do SMTP ficam só no painel, nunca no chat ou no app. Depois de configurar, faça um envio de teste para cada e-mail e confirme que chegou.

### 4.2 Criar as contas (caminho recomendado)

1. **Authentication → Users → Add user → Create new user**.
2. Informe o e-mail da pessoa e uma senha longa (mínimo 12 caracteres), definida **fora do chat**: de preferência a própria pessoa digita, ou ela é gerada num gerenciador de senhas e entregue pessoalmente. Marque a opção de confirmar o e-mail automaticamente, se aparecer.
3. A pessoa entra no app com esse e-mail e senha. Se quiser trocar a senha depois, use **Esqueci minha senha** **somente depois** que o SMTP estiver validado (4.1).

E-mails e senhas **nunca** vão para o código, para o `.env.local`, para o GitHub ou para o chat.

**Não recomendado: "Send invitation" (convite).** O link de convite abre o app com um evento de login do tipo *convite*, não de *recuperação de senha*, e a tela atual do app só mostra o formulário de "nova senha" no evento de recuperação. Se um convite for usado mesmo assim, a pessoa deve definir a senha via **Esqueci minha senha** (com SMTP validado), e esse caminho precisa ser conferido num teste real (seção 9).

Repita para a segunda pessoa. Ninguém deve digitar a senha da outra pessoa nem enviá-la no chat.

## 5. Ligar as duas contas ao casal (só no SQL Editor)

Os identificadores (UUIDs) das contas ficam **só no SQL Editor**; não precisa mandá-los para ninguém.

1. Em **SQL Editor → New query**, rode:

   ```sql
   select id, email from auth.users order by created_at;
   ```

2. Copie os dois `id`. Numa nova consulta, substitua os textos entre `< >` (mantendo as aspas simples) e rode **uma única vez**:

   ```sql
   select private.admin_provision_couple(
     'Nosso Radar',
     '<UUID-DA-PRIMEIRA-PESSOA>', '<Nome de exibição 1>',
     '<UUID-DA-SEGUNDA-PESSOA>',  '<Nome de exibição 2>'
   );
   ```

   O resultado é o identificador do grupo. A função recusa UUIDs iguais ou vazios e o banco não aceita mais de duas pessoas por grupo.

Essa função é bloqueada para o app e para qualquer chave: só funciona no SQL Editor do painel.

## 6. Configurar o app no computador (`.env.local`)

1. No painel: **Project Settings → API Keys** (ou **Data API**). Copie a **Project URL** e a **Publishable key**.
2. Na pasta `app`, copie `.env.example` para `.env.local` e preencha:

   ```
   VITE_SUPABASE_URL=https://xxxxxxxx.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxxxxxx
   ```

   No PowerShell, dentro da pasta `app`:

   ```powershell
   Copy-Item .env.example .env.local
   notepad .env.local
   ```

3. **Nunca** coloque a *secret key*, a `service_role` ou a senha do banco nesse arquivo nem em nenhum arquivo do app. Tudo que começa com `VITE_` vai parar no navegador de quem abrir o site.
4. `.env.local` está no `.gitignore` e não deve ser enviado ao GitHub.

## 6.1 Publicação pelo GitHub Pages (quando decidida)

O destino e a visibilidade ainda estão pendentes. O fluxo de publicação (GitHub Actions) já está preparado localmente, mas não foi executado no GitHub. Ele é de **disparo manual** (botão **Run workflow** em **Actions**), nunca automático. Para o site publicado conectar ao banco, cadastre no repositório, em **Settings → Secrets and variables → Actions → Variables**:

- `VITE_SUPABASE_URL` = Project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` = Publishable key

São valores públicos por natureza (vão para o navegador). Não cadastre ali *secret key*, `service_role`, senhas ou e-mails. Antes de publicar, confira no GitHub se o seu plano permite Pages a partir de repositório privado e lembre que o site publicado é acessível por quem tiver o endereço (os dados continuam protegidos pelo login).

## 7. Função de avatar (código pronto, publicação ainda não validada)

As fotos de perfil (tela de perfil, `src/components/ProfilePanel.tsx`) passam pela Edge Function `avatar` (`app\supabase\functions\avatar\index.ts`). Ela confere de novo o login do usuário (token JWT) dentro do próprio código, aceita só a foto da própria pessoa, converte para WebP e grava no bucket privado. A chave de servidor (`service_role`) é usada **apenas dentro do Supabase**, que a fornece automaticamente à função; ela nunca vai para o app nem para o seu computador.

**Status:** a função foi testada localmente no Deno 2.9.10, contra um Supabase **simulado** (20 de 20 casos), e o WebAssembly carregou do pacote npm fixado. **Nunca rodou no Supabase Edge real.** Considere os avatares **não prontos** até o teste da seção 9. Enquanto isso, o app mostra iniciais. Detalhes em `docs/AVATAR.md`.

Passo a passo (feito por você, quando decidir; nada é instalado no computador de forma global):

1. Precisa de Node.js (veja o README). No PowerShell, dentro da pasta `app`, o comando `npx supabase …` baixa a CLI do Supabase temporariamente, sem instalação global.
2. Login na CLI (abre o navegador para você autorizar):
   ```powershell
   npx supabase login
   ```
3. Descubra o **Reference ID** do projeto em **Project Settings → General** (não é segredo).
4. Publicar a função. O arquivo `supabase/config.toml` já deixa `verify_jwt = true` para `avatar`: o Supabase recusa chamadas sem login válido antes do código rodar, e o código confere o login de novo com `auth.getUser`. Não use `--no-verify-jwt`.
   ```powershell
   npx supabase functions deploy avatar --project-ref <REFERENCE-ID>
   ```
5. No painel, **Edge Functions → Secrets** (ou **Manage secrets**), crie `ALLOWED_ORIGINS` com os endereços de onde o app roda, separados por vírgula, por exemplo:
   `http://127.0.0.1:5173,https://<endereço-publicado>`
   Sem isso, a função recusa as chamadas, e `*` é ignorado. As chaves do projeto são fornecidas pelo próprio Supabase: `SUPABASE_URL` e, conforme o projeto, `SUPABASE_PUBLISHABLE_KEYS`/`SUPABASE_SECRET_KEYS` (chaves novas) ou `SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY` (antigas). A função procura, nesta ordem: a chave `default` das novas, os nomes no singular `SUPABASE_PUBLISHABLE_KEY`/`SUPABASE_SECRET_KEY` (CLI) e as antigas. Lista oficial: https://supabase.com/docs/guides/functions/secrets. Não copie nenhuma delas para o app.
6. Se algum passo der erro, copie a mensagem (sem tokens) e me envie; não tente contornar desligando a verificação de JWT.

Os avatares derivados do protótipo **não** são copiados para arquivos públicos.

## 8. Importar os quatro lugares do protótipo (só com confirmação)

- A importação é feita **dentro do app**, por uma pessoa logada, a partir do backup do protótipo. O app mostra uma prévia (contagens e autoria) e só grava depois da sua confirmação.
- A tela revalida a prévia e envia somente IDs antigos ainda ausentes. Lugares já importados não são reenviados, mesmo que tenham sido editados depois: suas edições ficam preservadas. Se o conjunto de IDs existentes mudar desde a prévia, é preciso conferir e confirmar novamente. A RPC também recusa conflitos concorrentes com conteúdo divergente, sem importar parcialmente.
- O arquivo original de backup permanece intocado. Relatórios não exibem coordenadas.

## 9. Testes reais antes de chamar de "pronto"

Fazer com as duas contas, em dois aparelhos ou duas janelas anônimas separadas:

- [ ] E-mail de teste do SMTP chega **para os dois** endereços.
- [ ] Login das duas pessoas; **Esqueci minha senha** chega para as duas, o link é aberto no mesmo navegador em que foi pedido (PKCE), a tela de nova senha abre e a senha nova funciona; **Sair** funciona. Um link vencido ou aberto em outro navegador precisa ser solicitado novamente.
- [ ] Se algum convite tiver sido usado: conferir o que a pessoa vê ao abrir o link e se consegue definir senha via **Esqueci minha senha**.
- [ ] Lugares, eventos, compras e datas especiais criados por uma pessoa aparecem para a outra.
- [ ] **Presentes:** o que uma pessoa anota **não** aparece para a outra (nem em lista, nem em tempo real, nem em backup exportado pela outra).
- [ ] Janela anônima **sem login**: não vê dado nenhum.
- [ ] Uma **terceira conta** (teste, criada e depois apagada): mesmo logada, não vê nada do casal.
- [ ] Avatar (quando a seção 7 estiver concluída): cada pessoa troca só a própria foto; fotos não abrem por link sem login.
- [ ] Exportar backup e conferir que o arquivo abre.
- [ ] Importação dos quatro lugares (seção 8), com confirmação.
- [ ] Teste nos dois celulares Android e aceite de vocês dois.

## 10. Backup

- **Exportar** um backup dos seus dados já existe no app (arquivo baixado no seu aparelho; seus Presentes entram só no seu backup).
- **Restaurar** um backup completo **ainda não está disponível**. Guarde os arquivos exportados em local seguro; a restauração será tratada numa etapa futura.

## 11. Datas especiais

- Nenhuma data vem pré-cadastrada. Datas do casal e aniversários são cadastrados **por vocês, no app**, na página Calendário.
- Cada data tem dia/mês, repete todo ano e pode ter ano inicial opcional. Ela não cria evento, não vira Combinado e não marca Topo!.
- 29/02 aparece em 28/02 nos anos que não são bissextos; o app mostra esse aviso.
