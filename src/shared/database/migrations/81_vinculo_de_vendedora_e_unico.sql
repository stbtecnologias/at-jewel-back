--- 81 — UM LOGIN, UMA VENDEDORA
---
--- Achado na revisao de 01/12, horas depois da 79 e da 80.
---
--- ==========================================================================
--- O QUE MUDOU DE PESO NESTA COLUNA.
---
--- `vendedoras.admin_user_id` nasceu na 22 para responder UMA pergunta de
--- tela: "qual carteira esta pessoa ve". Errar ali mostrava os numeros de
--- outra vendedora para quem ja e da casa — ruim, e visivel.
---
--- Desde a 79 ela responde OUTRA pergunta, muito mais sensivel: "de quem e
--- este lembrete". O conteudo de um lembrete e pessoal e cifrado, e a entrega
--- e por WhatsApp. Errar agora e mandar o texto da consulta medica de uma
--- pessoa para o celular de outra.
---
--- E ate aqui NADA impedia duas vendedoras de apontarem para o mesmo login:
--- a FK da 04 nao e unica, o indice da 22 nao e unico, e os dois caminhos que
--- leem o vinculo — `adotar` e `buscarPorAdminUserId` — usam `LIMIT 1` /
--- `findOne` SEM `ORDER BY`. Dois lugares escolhendo arbitrariamente, e que
--- podem escolher DIFERENTE na mesma rodada.
---
--- O erro nao precisa de ma fe: basta colar o mesmo id no campo de duas
--- vendedoras na tela de cadastro. Hoje a coluna esta nula para as 23 e
--- ninguem perceberia.
--- ==========================================================================
---
--- ==========================================================================
--- PARCIAL, E ESSE E O PONTO.
---
--- `WHERE admin_user_id IS NOT NULL` deixa QUALQUER numero de vendedoras sem
--- vinculo — que e o caso normal, e sera para sempre: a maioria nao tem
--- login. O unico que a restricao proibe e o que nao tem leitura possivel:
--- duas pessoas distintas reivindicando o mesmo login.
---
--- Aplica limpo: em 01/12 ha tres vinculos em producao (Nathalia, Faby e
--- Aline Pinho), todos distintos, e nenhum na copia local.
---
--- O `LIMIT 1` do codigo FICA. Ele deixa de ser a defesa e passa a ser o que
--- sempre devia ter sido: a forma de a consulta nao estourar num banco que
--- esta sendo consertado.
--- ==========================================================================

CREATE UNIQUE INDEX IF NOT EXISTS uq_vendedoras_admin_user_id
  ON vendedoras (admin_user_id) WHERE admin_user_id IS NOT NULL;

COMMENT ON COLUMN vendedoras.admin_user_id IS
  'O login desta vendedora, quando ela tem um. UNICO entre as vendedoras (uq_vendedoras_admin_user_id): e a afirmacao de que login e vendedora sao a MESMA pessoa, e desde a migracao 79 e ela que decide de quem e um lembrete.';
