--- 79 — O LEMBRETE PASSA A TER DOIS DONOS POSSIVEIS
---
--- Pedido do Lucas em 01/12/2026, depois de ser avisado de que "as vendedoras
--- nao estao conseguindo usar aquela funcionalidade de lembretes". O caso
--- relatado foi o da Keyciane:
---
---   "Helena, me lembra de ligar amanha as 09 para o cliente Rosangela."
---
--- E nao era defeito. O lembrete nunca existiu para vendedora comum: a
--- ferramenta so entrava quando o telefone de quem escreve TAMBEM estava em
--- `admin_users`. A Keyciane nao tem linha la — e o que a barrava nao era
--- permissao, era a chave estrangeira desta tabela.
---
--- ==========================================================================
--- UMA PESSOA, UMA LISTA — a decisao dele, e ela e quem desenha esta migracao.
---
--- Tres das dez vendedoras ativas acumulam os dois papeis (Nathalia, Faby e
--- Aline Pinho), e a Aline Pinho tem 56 lembretes vivos. Se o criterio do dono
--- fosse O CANAL — "pela Helena vai na coluna nova" —, os 56 dela sumiriam da
--- vista naquele canal e ela passaria a ter duas listas.
---
--- Entao o dono e A PESSOA, resolvido na aplicacao: quem tem login vinculado
--- grava sob `admin_user_id`, mesmo falando pela Helena; so quem nao tem usa a
--- coluna nova. O CHECK abaixo e o que torna isso uma INVARIANTE e nao uma
--- disciplina — nao existe linha com dois donos nem linha sem dono.
--- ==========================================================================

ALTER TABLE lembretes ALTER COLUMN admin_user_id DROP NOT NULL;

--- ==========================================================================
--- CASCADE, pelo mesmo motivo do `admin_user_id` na migracao 73: o lembrete e
--- da PESSOA. Vendedora removida do cadastro nao tem para quem receber, e a
--- linha orfa seria um lembrete que nunca toca e que ninguem consegue ver —
--- porque a unica leitura que existe e "os meus".
--- ==========================================================================
ALTER TABLE lembretes
  ADD COLUMN IF NOT EXISTS vendedora_id uuid
  REFERENCES vendedoras(id) ON DELETE CASCADE;

--- ==========================================================================
--- EXATAMENTE UM DOS DOIS, e nao "pelo menos um".
---
--- `(A IS NULL) <> (B IS NULL)` e um XOR que cobre os dois erros de uma vez:
--- linha sem dono nenhum (um lembrete que o cron encontra e nao sabe entregar)
--- e linha com os dois (duas respostas para "de quem e isto", que discordam no
--- dia em que o vinculo mudar).
---
--- Nomeado, e nao anonimo: e o nome que aparece no erro quando ele disparar, e
--- e por ele que o `db:verify` sabe perguntar.
--- ==========================================================================
ALTER TABLE lembretes ADD CONSTRAINT ck_lembretes_um_dono
  CHECK ((admin_user_id IS NULL) <> (vendedora_id IS NULL));

--- O par do `idx_lembretes_do_dono` para o lado novo. Mesma forma, mesma
--- razao: a leitura e sempre "os pendentes DESTE dono, por hora", e o dono
--- entra no WHERE — nunca num `if` depois de buscar.
CREATE INDEX IF NOT EXISTS idx_lembretes_da_vendedora
  ON lembretes (vendedora_id, quando) WHERE estado = 'PENDENTE';

COMMENT ON COLUMN lembretes.admin_user_id IS
  'Dono quando a pessoa tem login de painel. Exclusivo com vendedora_id (ck_lembretes_um_dono).';
COMMENT ON COLUMN lembretes.vendedora_id IS
  'Dono quando a pessoa e vendedora SEM login. Quem acumula os dois papeis grava em admin_user_id, mesmo falando pela Helena: uma pessoa, uma lista.';
