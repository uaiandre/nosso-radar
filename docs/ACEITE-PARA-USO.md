# Aceite para uso real: Nosso Radar

Atualizado em 29/12/2026. **Objetivo ainda não atingido:** uso compartilhado por duas pessoas em dois aparelhos, com Supabase real e dados privados. Implementação local não é produção. Para a revisão UX desta data, consulte `ATUALIZACAO-UX.md` e `COMO-ATUALIZAR-UX.md`; a sequência de instalação abaixo descreve o projeto original vazio, não deve ser repetida no projeto atual.

## Critérios e evidência disponível

| Entrega | Evidência local | Falta para aceitar uso real |
|---|---|---|
| Login individual e recuperação | Supabase SDK com PKCE; tela sem cadastro aberto; teste sintético de login | Projeto, dois usuários provisionados, SMTP e URLs de redirecionamento; testar recuperação para ambos |
| Lugares e eventos | CRUD conectado à API, coordenadas opcionais, versões para conflito; testes unitários e navegador com mock | Gravação/leitura nas duas contas e persistência após sair/entrar |
| Topo e sincronização | Cada pessoa escreve só o próprio Topo; não muda para Combinado; assinatura realtime só de tabelas compartilhadas | Confirmar realtime hospedado e atualização entre aparelhos |
| Mapa e filtro da área | MapLibre, filtros recolhidos e lista alternativa sem WebGL; atalhos de região São Paulo, Osasco, ABC e Guarulhos preservados na revisão UX local | Provedor acessível e interação real nos dois Androids; testes sintéticos bloqueiam tiles externos |
| Compras e Histórico | Itens compartilhados, conclusão/reabertura de evento; trigger preserva estado anterior | Conferir sincronização, conversa/lista preservadas e horário São Paulo nos aparelhos |
| Presentes estritamente privados | Filtro owner_id + RLS owner-only; fora de realtime, calendário, compras e backup alheio; SQL simulado e mock | Provar isolamento com contas A/B, anônimo e terceiro no projeto real |
| Datas anuais | Dia/mês e ano inicial opcional; 29/02 → 28/02 em ano comum; sem datas reais embutidas | Cadastro pelo usuário e conferência nos aparelhos |
| Perfil e avatar privado | Nome próprio; função de imagem testada no Deno com backend simulado; bucket privado no SQL | Deploy e execução Edge reais, Auth/Storage/CORS, troca/remoção com duas contas |
| PWA | Manifest/ícones, cache só do shell; service worker executado em sandbox | HTTPS e instalar/abrir nos dois Androids; sem promessa de escrita offline |
| Backup e importação | Exportação filtra Presentes do usuário; importação de lugares legados pede prévia/confirmação e não sobrescreve IDs existentes | Testar primeiro com dados sintéticos no projeto; só então confirmar importação dos quatro lugares reais |
| GitHub e publicação | Workflow manual, unidades + SQL/RLS + build + scanner; artefato só dist/ | Escolher repositório/visibilidade, verificar Pages no plano e autorizar publicação |
| Preservação | Revisão08 e backup privado continuam fora de app/; nenhuma migração real executada | Manter os originais intocados durante implantação e importação |

**Limite conhecido:** exportação está disponível, mas restauração completa do backup do app novo ainda não está implementada. A importação atual aceita apenas lugares do protótipo, não eventos/compras antigos nem backup schema 2. Não apresentar a exportação como restauração testada.

## Sequência de ativação

1. **Somente numa instalação nova:** criar projeto Supabase vazio e separado. Não ativar plano pago nem cobrança sem confirmação explícita; conferir opções, preços e limites no painel antes de confirmar.
2. Fornecer somente Project URL e Publishable key. Senhas, secret/service_role e links de recuperação nunca vão ao chat ou ao repositório.
3. **Somente numa instalação nova:** aplicar as quatro migrações iniciais e criar duas contas no painel, provisionando o grupo. No projeto atual não repetir isso: ver `COMO-ATUALIZAR-UX.md` para aplicar apenas a migração nova. Senhas digitadas fora do chat.
4. Configurar SMTP e redirecionamentos; testar login, sair e recuperar acesso com ambas as contas.
5. Testar CRUD/sincronização, Presentes e acesso anônimo/terceiro usando apenas registros sintéticos, em sessões separadas.
6. Publicar/testar a função de avatar e seu armazenamento privado; não desligar verificação de JWT para contornar erros.
7. Escolher destino/visibilidade GitHub e autorizar publicação. **Enviar somente o conteúdo da pasta app/ para a raiz do repositório, nunca a pasta pai Nosso-Radar/.** O site recebe somente dist/. Não subir design, prints ou backups.
8. Só após validação e confirmação do usuário, importar os quatro lugares pelo app. Preservar legacy_id, autoria e coordenadas; manter backup original.
9. Instalar via Chrome nos dois Androids e obter aceite das duas pessoas. Só então chamar de pronto para uso.

A etapa 5 pode usar endereço local para as sessões de desktop. URLs e ALLOWED_ORIGINS devem ser atualizadas e conferidas para o endereço HTTPS final antes da etapa 9. Nada deste documento autoriza upload de dados reais, cobrança ou publicação por conta própria.
