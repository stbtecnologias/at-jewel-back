-- ===========================================================================
-- AS DATAS DO CLIENTE — RF20, DESTRAVADO EM 18/12/2026.
--
-- O RF20 pedia as datas comemorativas do cliente desde 08/10/2026. Naquele
-- dia a medicao fechou a questao de onde elas NAO podiam morar:
--
--   `clientes` tinha 19 colunas e NENHUMA de data;
--   o texto livre (`observacao_geral`) estava vazio em 1.096 de 1.096;
--   `clientes_perfil` nunca tinha sido usada.
--
-- A conclusao foi "pedir campo proprio ao ERP, nao anotacao". Em 18/12 o
-- integrador mandou o catalogo de tipos — CASAMENTO e ANIVER, cada um com o
-- seu idErp — e avisou que passaria a enviar as datas. E o campo proprio.
--
-- ---------------------------------------------------------------------------
-- UMA TABELA, SEM CATALOGO DE TIPOS — DECISAO DO LUCAS, 18/12/2026.
--
-- Ele desenhou as sete colunas de uma vez:
--
--   "Nao quero criar uma tabela para guardar os tipos de data.. pensei em
--    simplificar.. uuid da tabela | uuid do cliente | cod do tipo(idErp) |
--    descricao do tipo(aqui ele chama cod erp) | data | updated | ativo"
--
-- Uma tabela de tipos com DOIS tipos seria um join para ler um rotulo. Os
-- dois campos do tipo vem juntos na linha, como `operacoes` ja faz
-- (`id_erp` = '9000000327', `codigo_erp` = 'DSC').
--
-- ---------------------------------------------------------------------------
-- O NOME NAO E "DATAS COMEMORATIVAS", E ISSO E DE PROPOSITO.
--
-- `src/shared/tempo/datas-comemorativas.ts` JA EXISTE e significa outra
-- coisa: o CALENDARIO DA LOJA — Natal, Dia das Maes, Pascoa, Carnaval, Dia
-- dos Namorados, Dia dos Pais. E o que responde "quem mais compra no Natal".
--
-- O que esta tabela guarda e a data PESSOAL do cliente: o aniversario dele, o
-- casamento dele. Mesmo nome, coisas diferentes, como agenda x lembrete.
-- Dai `clientes_eventos`, e nada neste trabalho se chama "comemorativa".
--
-- ---------------------------------------------------------------------------
-- CASAR PELO `tipo_id_erp`, NUNCA PELO `tipo_codigo_erp`.
--
-- O codigo e ROTULO: se o Safira renomear ANIVER, o codigo muda e o id nao.
-- Por isso o UNIQUE e por (cliente_id, tipo_id_erp), e e por ele que o upsert
-- reconhece a linha. O codigo fica guardado porque e o que se LE, nao o que
-- identifica.
--
-- ---------------------------------------------------------------------------
-- NADA LE ESTA TABELA AINDA, E ISSO TAMBEM E DE PROPOSITO.
--
-- Guardar e o passo um. A pergunta — "quem faz aniversario nos proximos 15
-- dias" — vem depois, com o dado real na mao. Por isso NAO existe aqui indice
-- por data, nem coluna gerada de mes/dia: seria indice adivinhado para uma
-- consulta que ninguem escreveu. Quando a pergunta existir, a migracao dela
-- traz o indice que ela precisa.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS clientes_eventos (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- CASCADE porque a data so existe por causa do cliente: cliente apagado,
  -- data apagada. Mesmo desenho dos itens da movimentacao.
  cliente_id       uuid        NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,

  -- O idErp do TIPO, que e quem identifica. Ver o bloco acima.
  tipo_id_erp      varchar(50) NOT NULL,

  -- O rotulo: 'ANIVER', 'CASAMENTO'. Nulavel porque e descricao, e descricao
  -- pode faltar sem que a linha deixe de fazer sentido.
  tipo_codigo_erp  varchar(50),

  -- `date` e nao `timestamptz`: aniversario nao tem hora nem fuso. O dia 14 de
  -- marco e o dia 14 de marco em Sao Paulo e em Tokyo.
  --
  -- NOT NULL de proposito: evento sem data nao e evento. O '1899-12-30' que o
  -- Safira manda quando nao tem data (o zero do Delphi, documentado na
  -- migracao 46) e barrado ANTES daqui, pelo `dataDoErp()` — a linha nao
  -- nasce. Guardar o zero do Delphi aqui faria uma cliente que faz
  -- aniversario em 1899, e um dia a agente falaria disso com ela.
  data             date        NOT NULL,

  atualizado_em    timestamptz NOT NULL DEFAULT now(),

  -- Nasce true e por ora nada desliga. Existe porque o dia em que o ERP
  -- disser "essa data saiu" e melhor desligar do que apagar.
  ativo            boolean     NOT NULL DEFAULT true,

  -- O QUE FAZ O UPSERT FUNCIONAR: um aniversario por cliente, um casamento
  -- por cliente. Tambem cobre a busca por cliente, entao nao ha indice
  -- separado para `cliente_id`.
  CONSTRAINT uq_clientes_eventos_tipo UNIQUE (cliente_id, tipo_id_erp)
);

COMMENT ON TABLE clientes_eventos IS
  'As datas PESSOAIS do cliente vindas do ERP (aniversario, casamento). NAO e o calendario da loja — esse vive em shared/tempo/datas-comemorativas.ts e responde "quem mais compra no Natal".';

COMMENT ON COLUMN clientes_eventos.tipo_id_erp IS
  'O idErp do tipo no Safira. E POR ELE que se casa a linha, nunca pelo codigo: o codigo e rotulo e pode ser renomeado.';

COMMENT ON COLUMN clientes_eventos.tipo_codigo_erp IS
  'O rotulo legivel do tipo: ANIVER, CASAMENTO. Serve para ler, nao para identificar.';

COMMENT ON COLUMN clientes_eventos.data IS
  'A data pessoal, sem hora e sem fuso. O 1899-12-30 do Delphi (sem data) e barrado antes de chegar aqui.';
