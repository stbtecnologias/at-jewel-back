-- ===========================================================================
-- O VALOR UNITARIO GANHA AS CASAS DO RATEIO — 02/12/2026.
--
-- O integrador mandou, e o envio voltou 400:
--
--   "itens.0.valorUnitario must be a number conforming to the specified
--    constraints"   (valorUnitario: 504.092085)
--
-- NAS PALAVRAS DELE: "quando ha descontos em uma operacao (venda) com varios
-- itens ha um rateio do valor unitario; caso nao tenha varias casas decimais,
-- quando somar os itens podera existir diferenca no valor total da venda em
-- comparacao com a soma dos itens".
--
-- ---------------------------------------------------------------------------
-- E POR QUE A COLUNA ENTRA JUNTO COM O VALIDADOR.
--
-- Eram DOIS portoes. Afrouxar so o `@IsNumber({ maxDecimalPlaces: 2 })` faria
-- o Postgres arredondar 504.092085 para 504,09 NA GRAVACAO, sem erro nenhum:
-- o integrador receberia 200, acharia que passou, e a soma dos itens
-- continuaria sem fechar com o total. O 400 estava protegendo os dois lados.
-- ---------------------------------------------------------------------------
--
-- (19,6) E NAO (15,6): mantem os mesmos 13 digitos inteiros de hoje. Trocar a
-- escala sem mexer na precisao encolheria o teto do valor, e um dia alguem
-- descobriria isso com um documento recusado.
--
-- SEGURA PARA TRAS: das 54.320 linhas da base, NENHUMA tem mais de 2 casas
-- (medido em 02/12). Ninguem perde dado, e `numeric(15,2)` -> `numeric(19,6)`
-- nao reescreve a tabela no Postgres 12+ quando so a escala cresce dentro da
-- mesma familia — mas, com 54 mil linhas, mesmo uma reescrita seria rapida.
--
-- O QUE MUDA NA LEITURA: `quantidade numeric(10,4) * valor_unitario` passa a
-- devolver escala 10 em vez de 6, entao as somas carregam fracao de centavo.
-- Quem mostra dinheiro arredonda na apresentacao, como manda a decisao de
-- 27/10 — e a soma dos itens passa a bater com o total do documento, que e o
-- motivo de tudo isto.
--
-- NAO TOCA EM `itens_venda`: a tabela do modulo de vendas tem o mesmo limite
-- de 2 casas e esta com ZERO linhas. Decisao do Lucas em 02/12: ajustar so o
-- que o integrador pediu, e voltar aqui se ele falar do item de venda.
-- ===========================================================================

ALTER TABLE movimentacoes_itens
  ALTER COLUMN valor_unitario TYPE numeric(19, 6);

COMMENT ON COLUMN movimentacoes_itens.valor_unitario IS
  'Preco unitario JA COM DESCONTO, em ate 6 casas decimais: o ERP rateia o '
  'desconto do documento entre os itens, e com 2 casas a soma dos itens nao '
  'fecha com o total. Ver a migracao 82.';
