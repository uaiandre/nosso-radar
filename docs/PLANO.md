# Nosso Radar: implementação para uso real

Autorizado pelo usuário em 28/12/2026: sair da prévia e construir app funcional com Supabase e duas contas. Este plano não declara produto pronto nem altera os protótipos anteriores.

## Escopo
- Preservar identidade noturna rosa/pêssego, Barlow/Barlow Condensed; mobile Android primeiro.
- React + TypeScript + Vite, Supabase Auth/Postgres/RLS, hospedagem estática HTTPS. Nenhuma senha administrativa no cliente/repositório.
- Radar: lugares tipados, categorias/culinária/vegano manual, coordenadas opcionais por toque/clique, edição/reposicionamento; um lugar reúne vários eventos. Atalhos de região e filtro da área vista.
- Eventos: modelos, data/hora opcionais (São Paulo), orçamento manual inclusive individual, Topo próprio sem automatismos, conversa, listas por evento, conclusão/reabertura, edição/arquivamento/exclusão com confirmação.
- Compras compartilhadas: itens avulsos organizados Casa/Carro/Mercado/Outros e listas dos eventos, falta/comprado e desfazer.
- Presentes: caderno estritamente privado por usuário. Destinatário e ideia obrigatórios; ocasião/link/observação opcionais. Sem estados obrigatórios, sem compartilhamento, sem reflexos no calendário, avisos ou export do parceiro.
- Datas especiais compartilhadas: dia/mês anuais e ano inicial opcional, no calendário sem criar eventos/Combinado. Não embutir datas pessoais em fonte/seed; cadastro no app. Datas pessoais são configuradas apenas após login, nunca no repositório. 29/02 exibido em 28/02 em anos não bissextos, regra documentada na UI.
- Perfil privado do casal, avatar só do próprio usuário, login/sair/recuperação. Sem cadastro aberto.
- PWA: só shell estático em cache, nunca API/sessão/avatares. Sem fila offline: alterações só confirmadas após resposta; conflito de versão preserva rascunho.

## Etapas e critérios
1. Estrutura isolada em app/, contratos e banco, testes de regras RLS sintéticos.
2. UI funcional e integração Supabase; build/typecheck/unidades e testes de navegador isolado.
3. Revisão independente de privacidade, autorização e pacote publicável.
4. Configurar projeto/duas contas com usuário, aplicar migrações e validar duas sessões reais + anônimo/terceiro, incluindo Presentes e avatares. Nunca declarar estes testes concluídos com mocks.
5. Migrar quatro lugares com confirmação e relatório de contagens/IDs/autoria sem expor coordenadas. Importação privada no app; backup original intocado.
6. Publicar somente app/ e somente artefato dist/ no site, com consentimento da visibilidade e destino; nenhum arquivo da raiz/design/backups/prints entra no Git.
7. Teste real nos dois Androids e aceite do usuário antes de chamar pronto para uso.

## Dependências externas / bloqueios conhecidos
- Acesso ao painel Supabase não disponível por integração instalada. URL/chave pública e projeto do usuário ainda não informados. Nenhum projeto provisionado por esta implementação.
- E-mails/UUIDs das duas contas e destino GitHub ainda não informados. Não pedir senhas no chat.
- Nenhum custo, alteração global do PC ou publicação automática autorizados por este plano.
- Avatares derivados existentes não serão copiados para arquivos públicos; iniciais funcionam até upload privado.

## Política de preservação
Revisão08 e todos os backups preservados. Não navegar nem recarregar abas reais. Testes com dados sintéticos e contextos isolados. Relatórios distinguem validação local de integração real.
