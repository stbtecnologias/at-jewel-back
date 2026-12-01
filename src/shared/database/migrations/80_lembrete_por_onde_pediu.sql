--- 80 — O LEMBRETE CHEGA POR ONDE FOI PEDIDO
---
--- Decisao do Lucas em 01/12/2026, horas depois da 79, quando ele perguntou o
--- que eu queria dizer com "o lembrete passa a chegar pelo numero da
--- Anastasia". Explicado em concreto, virou conserto e nao preferencia.
---
--- ==========================================================================
--- O CASO QUE QUEBRA, E POR QUE ELE NAO E DETALHE.
---
--- Desde a 79 o disparo escolhia o numero pelo TIPO DO DONO: dono USUARIO
--- saia pela Anastasia, dono VENDEDORA pela Helena. E o dono de quem acumula
--- os dois papeis e sempre USUARIO — mesmo quando ela falou com a Helena.
---
--- Para a Nathalia, que tem um numero so, isso ja era errado de leve: ela
--- pedia num chat e era respondida noutro, no mesmo celular.
---
--- Para a ALINE PINHO e grave. O login dela esta num telefone DIFERENTE do
--- WhatsApp de vendedora. Ela pede a Helena, de um aparelho, e o lembrete
--- chega no OUTRO. Uma funcionalidade que existe para alcancar a pessoa
--- entregando o aviso onde ela nao esta — e e justamente ela quem mais usa:
--- 56 dos 57 lembretes da base sao dela.
--- ==========================================================================
---
--- ==========================================================================
--- POR QUE UMA COLUNA, E NAO MAIS UMA DEDUCAO.
---
--- Deduzir o canal do dono foi exatamente o erro acima: duas perguntas
--- diferentes — "de quem e" e "por onde ela falou" — respondidas pelo mesmo
--- dado. Elas discordam no caso de quem tem os dois papeis, que e o unico
--- caso em que o disparo precisava acertar.
---
--- O canal e um FATO do momento em que o lembrete nasceu, e fato se grava.
--- ==========================================================================

ALTER TABLE lembretes ADD COLUMN IF NOT EXISTS canal varchar(20);

--- As 57 linhas de hoje nasceram TODAS na Anastasia, e isso nao e suposicao:
--- a Helena so ganhou a ferramenta hoje, na 79. O preenchimento e a verdade
--- do historico, nao um valor de conveniencia.
UPDATE lembretes SET canal = 'ANASTASIA' WHERE canal IS NULL;

--- ==========================================================================
--- NOT NULL E SEM DEFAULT, de proposito.
---
--- Um DEFAULT faria a linha gravada por um caminho que ESQUECEU de dizer o
--- canal virar 'ANASTASIA' em silencio — e o sintoma seria o mesmo defeito
--- que esta migracao conserta, de volta e mais dificil de ver. Sem default,
--- quem esquecer quebra na hora.
--- ==========================================================================
ALTER TABLE lembretes ALTER COLUMN canal SET NOT NULL;

ALTER TABLE lembretes ADD CONSTRAINT ck_lembretes_canal
  CHECK (canal IN ('HELENA', 'ANASTASIA'));

COMMENT ON COLUMN lembretes.canal IS
  'Por onde a pessoa PEDIU, e por onde o aviso volta. Nao se deduz do dono: para quem acumula vendedora e gestao as duas respostas divergem, e o disparo precisa desta.';
