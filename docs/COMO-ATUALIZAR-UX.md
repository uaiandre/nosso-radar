# Atualização UX pelo navegador

## Estado desta entrega
Atualização do app real autorizada; pacote diferencial preparado, mas nada desta atualização foi publicado ou executado no Supabase hospedado. Não precisa trocar URL/chave pública, recriar contas/grupo ou republicar a função avatar.

## Ordem segura antes de publicar
1. No app atual, exportar um backup em Backup e dados e guardar o arquivo fora do repositório. A restauração completa ainda não existe: backup não equivale a rollback automático.
2. No Supabase, abrir SQL Editor > New query. Copiar o conteúdo de `supabase/migrations/20261229120000_ux_market_trips.sql` e executar **somente esse script novo**. Não reaplicar as quatro migrações de instalação. O script usa uma transação; se der erro, não seguir para o frontend.
3. Aguardar confirmação do resultado antes de continuar. A migração também remove três restrições que vinculavam culinária, opção vegana e preço ao tipo do lugar: isso permite mudar Restaurante para Multiuso sem apagar metadados existentes. Os valores aceitos e limites de cada campo continuam valendo. A versão antiga continua compatível com o campo novo nulo e os tipos adicionados; os dados não são reclassificados.
4. No outro PC, baixar e usar Extrair Tudo no ZIP fonte. **Não fazer upload de pasta inteira por cima do repositório sem conferir a prévia:** pela interface web do GitHub, arquivos novos podem ser enviados por Add file > Upload files, mas arquivos existentes em caminhos iguais podem precisar ser substituídos via edição individual, GitHub Desktop ou outro método verificado. Manter `src`, `public`, `supabase`, `tests`, `scripts` e `.github` na raiz, não dentro de pasta extra; conferir também os arquivos ocultos fornecidos. Não enviar o ZIP nem backup, `.env.local`, node_modules ou dist.
5. Antes de fazer o commit, confirmar que a interface realmente mostra cada arquivo como **adicionado ou substituído**, incluindo os existentes, e não como uma cópia aninhada. O usuário autorizou a atualização do repositório, desde que nada existente se perca. Isso ainda não publica: o workflow é manual.
6. Somente após autorização para publicar e confirmação do commit, em Actions escolher Publicar no GitHub Pages (manual) > Run workflow. Manter as variables públicas existentes. O workflow testa unidades, SQL/RLS local, build e distribuição antes do deploy.
7. Só após o workflow concluir, abrir o app. Se houver rascunhos, copiar/salvar antes de atualizar a página. Não limpar dados do navegador por padrão.

## Aceite de uso real, após atualização
- Cada pessoa entra na própria conta. Criar um lembrete Mercado e conferir autor na outra conta.
- Criar uma ida Mercado com lista ativa; escolher só alguns lembretes. Confirmar que os demais ficaram pendentes e nenhum item foi duplicado.
- Tirar um item da ida; conferir que voltou aos lembretes e manteve quem pediu.
- Marcar comprado e desfazer. Conferir sincronização e erros/conflitos, sem alegar que estar offline grava.
- Multiuso: editar/criar somente um registro autorizado e selecionar várias atividades opcionais em um evento. Topo/data não mudam Ideia para Combinado.
- Conferir presentes com as duas contas: cada uma vê somente os próprios. Conferir avatar e mapa, além do layout no Android.
- Não importar os lugares legados nem reclassificar os registros reais nesta atualização sem outra confirmação.

## Observações
- Uma ida encerrada/desativada mantém as seleções para consulta; “Tirar da ida” libera o lembrete sem apagar. Antes de mudar Mercado para outro tipo, retirar os lembretes selecionados.
- Itens criados diretamente na lista de um evento mantêm a regra anterior: excluir aquele evento exclui sua lista dedicada. Lembretes selecionados por referência não são apagados ao excluir a ida.
- Se o novo frontend for publicado antes do SQL, o carregamento pode falhar por falta de `trip_event_id`. Não alterar RLS nem liberar acesso para tentar contornar isso; aplicar a migração correta.
