# Nosso Radar (app)

App do casal para lugares, eventos, calendário, compras compartilhadas, histórico e um caderno de presentes **privado** de cada pessoa. React + TypeScript + Vite, com Supabase (login, banco com regras de acesso por linha e armazenamento privado).

> **Revisão UX local, 29/12/2026.** Esta cópia prepara Multiuso, atividades opcionais múltiplas e Mercado com lembretes/itens selecionados por ida. Não foi publicada nem aplicada ao Supabase hospedado. O usuário já havia confirmado uso do app anterior, sincronização entre aparelhos com a própria conta e upload de avatar. Isso não valida compartilhamento entre duas contas. Ver `docs/ATUALIZACAO-UX.md` para os testes desta revisão e `docs/COMO-ATUALIZAR-UX.md` para a sequência futura.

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

## Validação desta revisão

Os resultados atuais ficam em `docs/ATUALIZACAO-UX.md`. Testes do app anterior não substituem os testes desta atualização. Nenhum teste local/sintético comprova o Supabase hospedado, duas contas reais, envio de e-mail ou Android físico.

## Segurança e privacidade (resumo)

- E-mail: convites e recuperação de senha dependem de SMTP configurado e testado (o envio padrão do Supabase pode não chegar à segunda pessoa).
- Sem cadastro público: as duas contas são criadas no painel do Supabase e ligadas ao casal por uma função administrativa que só roda no SQL Editor.
- Visitantes sem login e qualquer terceira conta não têm acesso a dados.
- **Presentes**: cada pessoa lê e altera só os próprios; ficam fora do tempo real e não aparecem no calendário, nas compras, em avisos ou no backup da outra pessoa.
- Avatares em bucket privado; upload só pela função `avatar` no servidor (`supabase/functions/avatar/`). O usuário confirmou upload no app anterior. Esta revisão preserva o endpoint e não publica uma nova Edge Function.
- Modo offline: o app guarda em cache só os arquivos estáticos (telas, fontes, ícones), nunca dados, sessão ou avatares. Sem fila offline: uma alteração só conta como salva depois da resposta do servidor.
- Nenhum registro real de lugares, datas, fotos ou listas foi incluído nesta entrega. O leitor legado mantém os aliases de autoria já existentes para compatibilidade com o protótipo; isso não importa registros automaticamente.

## Publicação futura desta revisão

- Repositório já usado pelo usuário: <https://github.com/uaiandre/nosso-radar>.
- Aplicar **somente a nova migração** antes de substituir o frontend, quando essa etapa for autorizada. Não reaplicar as quatro migrações antigas nem criar outro grupo/contas.
- Somente o conteúdo desta pasta entra no repositório; o workflow publica somente `dist/`.
- Nunca enviar `.env.local`, backups, recuperação, protótipos ou fotos pessoais.
- A nova migração acrescenta tipos/coluna e remove três checks que ligavam metadados ao tipo do lugar; não renomeia em massa nem importa registros antigos.

## Backup

Exportar backup já existe no app. **Restauração completa ainda não está disponível.**
