# Nosso Radar (app)

App do casal para lugares, eventos, calendário, compras compartilhadas, histórico e um caderno de presentes **privado** de cada pessoa. React + TypeScript + Vite, com Supabase (login, banco com regras de acesso por linha e armazenamento privado).

> **Status: ativação em andamento (28/12/2026).** Usuário informou projeto Supabase criado, quatro scripts aplicados e duas contas provisionadas no mesmo grupo. URL e chave pública configuradas localmente; build passou. Auth respondeu HTTP 200, cadastro público e login anônimo desativados; consultas sem login a places/gifts/profiles foram negadas. **Ainda não validamos login entre contas nem publicamos o app.** RLS A/B/terceiro, SMTP/recuperação, avatar e aceite nos Androids pendentes (ver docs/CONFIGURAR-SUPABASE.md, seção 9).

## Documentos

- `docs/PLANO.md`: escopo, etapas e critérios.
- `docs/ACEITE-PARA-USO.md`: auditoria de cada entrega, limites atuais e sequência até o teste real nos dois Androids.
- `docs/CONFIGURAR-SUPABASE.md`: passo a passo pelo navegador para criar o projeto, aplicar o banco e criar as duas contas.

## Rodar no computador

Requisito: **Node.js** (versão LTS recente; 22 ou superior recomendado). Para conferir se está instalado, no PowerShell: `node -v`. Se o comando não existir, instale pelo site oficial <https://nodejs.org> (versão LTS) antes de continuar.

No PowerShell, dentro da pasta `app`:

```powershell
npm install          # baixa as dependências (só na primeira vez ou após mudanças)
npm run dev          # abre em http://127.0.0.1:5173/
npm test             # testes unitários
npm run typecheck    # conferência de tipos
npm run build        # gera a pasta dist/ para publicação
```

Sem o arquivo `.env.local` (seção 6 do guia do Supabase), o app abre mas não conecta a nenhum banco.

## Verificações locais em 28/12/2026

- TypeScript e build sem erros; 180/180 testes unitários concluídos com sucesso; 177/177 verificações SQL/RLS em PostgreSQL simulado. Nada disso valida o Supabase hospedado. Os comandos locais passaram pelo runtime Bun disponível no ambiente; a execução do workflow em Node/Linux no GitHub ainda não foi realizada.
- Navegador isolado (Edge, duas contas sintéticas, registros de outro casal simulados, rede externa bloqueada): **268/268 verificações, 26/26 cenários** no `tests/browser-report.json` (ignorado pelo Git). Inclui CRUD, Topo, datas anuais, isolamento de Presentes, backup, reimportação sintética sem sobrescrever edições, callbacks inválidos de recuperação, logout, revogação, Histórico (concluir, reabrir e arquivar), alteração de nome vista pelas duas contas, prévia/cancelamento de foto sintética e Realtime **simulado**. O upload real de avatar não foi testado pelo navegador. Mock não substitui RLS, Edge Functions, Storage, SMTP nem testes com contas reais.
- PWA offline: 8/8 checks em Edge isolado, somente cache do shell sem dados nem sessão. A build de teste com mock fica fora de `app/`, em pasta temporária. `dist/` agora contém uma build local com a URL e a publishable key reais, sem publicação, e é ignorado pelo Git. O workflow manual verifica unidades, SQL/RLS simulado, build e scanner antes do artefato.

## O que é necessário para a próxima etapa

A URL e a publishable key foram fornecidas e configuradas localmente. Falta decidir/autorizar hospedagem e validar login, isolamento e sincronização com contas reais, além de SMTP/recuperação e avatar. Nunca envie senha, chave secreta ou service_role para o chat nem coloque esses valores no app.

## Segurança e privacidade (resumo)

- E-mail: convites e recuperação de senha dependem de SMTP configurado e testado (o envio padrão do Supabase pode não chegar à segunda pessoa).
- Sem cadastro público: as duas contas são criadas no painel do Supabase e ligadas ao casal por uma função administrativa que só roda no SQL Editor.
- Visitantes sem login e qualquer terceira conta não têm acesso a dados.
- **Presentes**: cada pessoa lê e altera só os próprios; ficam fora do tempo real e não aparecem no calendário, nas compras, em avisos ou no backup da outra pessoa.
- Avatares em bucket privado; upload só pela função `avatar` no servidor (`supabase/functions/avatar/`). Código existe, mas publicação e processamento de imagem **ainda não validados**: não pronto até teste real.
- Modo offline: o app guarda em cache só os arquivos estáticos (telas, fontes, ícones), nunca dados, sessão ou avatares. Sem fila offline: uma alteração só conta como salva depois da resposta do servidor.
- Nenhum dado pessoal (datas, aniversários, nomes, lugares) vem embutido no código ou nas migrações. Tudo é cadastrado no app.

## Publicação (pendente de decisão)

- Destino no GitHub e visibilidade do repositório (público/privado) **ainda não definidos**; nada é publicado sem essa decisão.
- Somente a pasta `app/` entra no Git, e somente o conteúdo gerado em `dist/` vai para o site.
- Hospedagem (ex.: GitHub Pages) ainda não conferida: se o seu plano permite publicar a partir de repositório privado e se o site fica público precisa ser verificado antes. Um site estático publicado é acessível por quem tiver o endereço; os dados continuam protegidos pelo login.
- **Nunca** entram no Git ou no site: a pasta raiz `Nosso-Radar`, `design/`, protótipos, arquivos de recuperação, backups, prints, `.env.local`.

## Backup

Exportar backup já existe no app. **Restauração completa ainda não está disponível.**
