-- ===========================================================================
-- O DESCONTO QUE O ERP PASSOU A MANDAR — 18/12/2026.
--
-- A migracao 46 escreveu, em 2026: "o ERP nao manda campo de desconto
-- separado". Isso deixou de ser verdade. O integrador mandou o JSON que ele
-- ja monta, e nele o desconto vem EXPLICITO, nos dois niveis:
--
--   documento:  "valor": 95972.00, "descontovalor": 6428.00,
--               "valorsemdesconto": 102400.00
--   item:       "valorUnitario": 15.327, "descontovalor": 1.703,
--               "valorUnitariosemdesconto": 17.030
--
-- A GRAFIA ACIMA E A DELE, E FICOU SO NO REGISTRO: em 18/12 o Lucas decidiu
-- padronizar antes de ligar, entao a API recebe `descontoValor`,
-- `valorSemDesconto` e `valorUnitarioSemDesconto`, como todos os vizinhos.
-- Padronizar DEPOIS de ligar seria caro: `forbidNonWhitelisted` recusa o
-- documento inteiro por um campo com nome desconhecido.
--
-- ---------------------------------------------------------------------------
-- O DESCONTO DO ITEM E POR UNIDADE, E A CONTA PROVA.
--
-- No item 2 do envio: 17,030 - 15,327 = 1,703, com quantidade 2. O desconto
-- da LINHA, portanto, e 3,406 — o dobro. Por isso a coluna do item se chama
-- `desconto_valor` ao lado de `valor_unitario_sem_desconto`, e guarda o
-- numero POR UNIDADE, exatamente como chegou. Quem quiser o desconto da linha
-- multiplica pela quantidade; quem gravar o total da linha aqui corrompe a
-- escala.
--
-- ---------------------------------------------------------------------------
-- NADA DO QUE JA EXISTE MUDA DE SIGNIFICADO.
--
-- `movimentacoes.valor` CONTINUA sendo o LIQUIDO (95.972,00 no exemplo), e
-- `movimentacoes_itens.valor_unitario` continua sendo o unitario JA COM
-- desconto, com as 6 casas que a migracao 82 abriu para o rateio. Estas
-- quatro colunas apenas ACRESCENTAM o que antes se perdia. Nenhuma leitura
-- existente muda de resultado.
--
-- ---------------------------------------------------------------------------
-- NULO NAO E ZERO.
--
-- As quatro entram NULAS, e nulo quer dizer "este documento chegou antes
-- desta mudanca" — nao "desconto zero". A diferenca importa porque os dois
-- leitores de analytics devolvem hoje `0 AS descontoTotal` com o comentario
-- "zero e medido, nao omissao": quando eles passarem a somar estas colunas,
-- misturar nulo com zero faria a medida mentir sobre o historico.
--
-- Para a base antiga ganhar desconto, o integrador precisa REENVIAR o
-- periodo: o PUT /movimentacoes e upsert por id_erp, entao o reenvio
-- preenche as colunas sem nenhum UPDATE feito a mao aqui.
--
-- ---------------------------------------------------------------------------
-- ADITIVA E SO. Quatro ADD COLUMN IF NOT EXISTS, nulaveis, sem default, sem
-- indice e sem FK: nao reescreve tabela, nao trava leitura e o codigo velho
-- nao conhece as colunas. Rollback = nao precisar de rollback.
-- ===========================================================================

ALTER TABLE movimentacoes
  ADD COLUMN IF NOT EXISTS desconto_valor numeric(15, 2),
  ADD COLUMN IF NOT EXISTS valor_sem_desconto numeric(15, 2);

COMMENT ON COLUMN movimentacoes.desconto_valor IS
  'Desconto do DOCUMENTO (`descontoValor` no PUT /movimentacoes). NULO quer dizer '
  '"chegou antes da migracao 84", e nao desconto zero. `valor` continua sendo '
  'o liquido.';

COMMENT ON COLUMN movimentacoes.valor_sem_desconto IS
  'Valor BRUTO do documento (`valorSemDesconto` no PUT /movimentacoes): '
  'valor_sem_desconto - desconto_valor = valor. NULO = chegou antes da 84.';

ALTER TABLE movimentacoes_itens
  ADD COLUMN IF NOT EXISTS desconto_valor numeric(19, 6),
  ADD COLUMN IF NOT EXISTS valor_unitario_sem_desconto numeric(19, 6);

COMMENT ON COLUMN movimentacoes_itens.desconto_valor IS
  'Desconto POR UNIDADE do item (`descontoValor`), nao da linha: no envio de '
  '18/12, 1,703 com quantidade 2 — a linha teve 3,406. Mesma escala do '
  'valor_unitario. NULO = chegou antes da migracao 84.';

COMMENT ON COLUMN movimentacoes_itens.valor_unitario_sem_desconto IS
  'Preco unitario BRUTO (`valorUnitarioSemDesconto`): '
  'valor_unitario_sem_desconto - desconto_valor = valor_unitario. '
  'NULO = chegou antes da migracao 84.';
