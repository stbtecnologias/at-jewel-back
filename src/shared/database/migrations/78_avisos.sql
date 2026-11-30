--- 78 — O RECADO DA GESTAO PARA A EQUIPE
---
--- Pedido do Lucas em 30/11/2026: a gestao escreve um recado conversando com a
--- Anastasia e ele sai pela Helena para as vendedoras. Os exemplos dele foram
--- "Bom dia, gente. Avisando que falta 9 mil em vendas para o final do ano." e
--- o recado de recesso de fim de ano.
---
--- ==========================================================================
--- POR QUE TABELA, E NAO `agente_eventos`.
---
--- O desenho tinha escolhido gravar no `agente_eventos`: ele ja tem
--- `vendedora_id`, `correlation_id`, `payload` jsonb e leitura indexada. Mas
--- aquele modulo tem DUAS defesas no caminho da escrita — `chavesForaDaAllowlist`
--- e `detectarPiiNoPayload` —, as duas rejeitando com 422 antes de gravar, e
--- para o detector `mensagem`, `text`, `conteudo` e `body` sao chaves
--- explicitamente PROIBIDAS. A regra de ouro esta em caixa alta no
--- `allowlist-payload.ts`:
---
---   "agente_eventos.payload carrega apenas METADADOS operacionais. PII vive
---    nas tabelas proprias com cifragem AES-256-GCM. Nunca no payload."
---
--- O texto de um recado e justamente texto livre. Alargar a allowlist para
--- caber ele seria alargar um controle que esta no caminho de escrita de TODO
--- evento do sistema (Anastasia, Helena, Sofia, n8n) para carregar exatamente
--- o que a documentacao dele manda nao carregar.
---
--- Com a substancia aqui, a linha de evento do recado so precisa de `canal` e
--- `origem`, as duas JA permitidas: o `agente_eventos` nao muda em nada.
--- ==========================================================================
---
--- ==========================================================================
--- E POR QUE O RASCUNHO E LINHA, E NAO MEMORIA.
---
--- A previa e o que a gestao JA VIU e aprovou. Guardar em RAM — como o
--- `MemoriaConversaService` guarda "o que estavamos falando" — faria um deploy
--- no meio da conversa apagar um texto aprovado esperando ordem de envio, e o
--- codigo que ela tem na mao na conversa deixaria de valer sem explicacao.
---
--- E e o que torna "ajusta quantas vezes quiser" um UPDATE em vez de estado
--- complicado: preparar de novo sobrescreve, e o codigo velho morre com a
--- linha velha.
--- ==========================================================================

CREATE TABLE IF NOT EXISTS avisos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  --- ======================================================================
  --- CASCADE, pelo mesmo motivo da `lembretes`: o aviso e da PESSOA que o
  --- escreveu. Quem saiu da empresa nao tem recado para consultar, e uma
  --- linha orfa seria um rascunho que ninguem consegue ver — porque nao
  --- existe leitura de rascunho sem dono.
  --- ======================================================================
  solicitante_id  uuid NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,

  --- O que ela repete na conversa para confirmar o envio.
  ---
  --- Curto porque e lido e redigitado numa conversa de WhatsApp; o alfabeto da
  --- aplicacao exclui I, O, 0 e 1 por isso mesmo. NAO e segredo: ele e um
  --- handshake, e o que ele garante e que nada sai sem alguem ter visto a
  --- previa. O dono entra no WHERE junto, entao um codigo vazado nao serve na
  --- mao de outra pessoa.
  codigo          varchar(12) NOT NULL,

  --- [ENCRYPTED] O recado como a gestao escreveu, cifrado pelo transformer da
  --- aplicacao (AES-256-GCM, o mesmo de `lembretes.texto` e de
  --- `atendimento_interacoes.relato`).
  ---
  --- Cifrado porque e texto livre e imprevisivel, e porque e comunicacao
  --- interna da empresa com as vendedoras: meta, recesso, cobranca.
  ---
  --- SEM HASH AO LADO, deliberadamente: nao existe busca por igualdade de
  --- texto de recado. A unica leitura e "os que sairam", por data.
  texto           text NOT NULL,

  --- RASCUNHO -> ENVIADO | CANCELADO.
  ---
  --- `varchar` + CHECK, e nao um TYPE do Postgres: acrescentar estado num enum
  --- e migracao com trava de tabela, e esta lista e de produto — a mesma
  --- decisao da migracao 73.
  ---
  --- E O `estado` E QUEM IMPEDE MANDAR DUAS VEZES. O resgate por codigo
  --- pergunta pelo RASCUNHO; depois de enviado nao existe mais caminho de
  --- leitura por codigo. Nao e um `if` na aplicacao.
  estado          varchar(20) NOT NULL DEFAULT 'RASCUNHO',

  criado_em       timestamptz NOT NULL DEFAULT now(),
  enviado_em      timestamptz,

  CONSTRAINT ck_avisos_estado
    CHECK (estado IN ('RASCUNHO', 'ENVIADO', 'CANCELADO'))
);

CREATE TABLE IF NOT EXISTS avisos_destinatarios (
  aviso_id        uuid NOT NULL REFERENCES avisos(id) ON DELETE CASCADE,

  --- CASCADE tambem: destinataria de vendedora removida do cadastro nao tem
  --- nome para mostrar na consulta, e a linha sem nome seria pior que a
  --- ausencia dela.
  vendedora_id    uuid NOT NULL REFERENCES vendedoras(id) ON DELETE CASCADE,

  --- PREVISTO -> ENVIADO | SEM_WHATSAPP | FALHOU.
  ---
  --- O PREVISTO nasce no PREPARO: e a previa dizendo para quem vai, gravada.
  --- O envio o troca pelo resultado REAL de cada uma — e e isso que faz a
  --- Anastasia poder dizer "enviado para 6; a Fulana esta sem WhatsApp e nao
  --- recebeu" em vez de so "enviado".
  estado          varchar(20) NOT NULL DEFAULT 'PREVISTO',

  enviado_em      timestamptz,

  PRIMARY KEY (aviso_id, vendedora_id),

  CONSTRAINT ck_avisos_destinatarios_estado
    CHECK (estado IN ('PREVISTO', 'ENVIADO', 'SEM_WHATSAPP', 'FALHOU'))
);

--- ==========================================================================
--- UM RASCUNHO POR PESSOA, garantido pelo BANCO e nao por um `if`.
---
--- E isto que faz "ajustar e preparar de novo": nao ha duas previas vivas da
--- mesma pessoa, entao nao ha como mandar a versao que ela abandonou. E, de
--- quebra, rascunho abandonado nao acumula — e no maximo um por pessoa,
--- sobrescrito no proximo preparo —, entao nao ha expurgo a escrever.
--- ==========================================================================
CREATE UNIQUE INDEX IF NOT EXISTS idx_avisos_rascunho_do_dono
  ON avisos (solicitante_id) WHERE estado = 'RASCUNHO';

--- A leitura do `consultar_avisos`: "os MEUS que sairam, do mais recente".
---
--- COM O DONO NA FRENTE, como o `idx_lembretes_do_dono` da 73 — e pela mesma
--- razao: nao existe caminho de leitura de aviso sem dono. Quem gerencia uma
--- equipe nao le o recado da administracao, e o dono entra no WHERE e nao num
--- `if` depois de buscar.
CREATE INDEX IF NOT EXISTS idx_avisos_enviados_do_dono
  ON avisos (solicitante_id, enviado_em DESC) WHERE estado = 'ENVIADO';

COMMENT ON TABLE avisos IS
  'Recado da gestao para as vendedoras, escrito conversando com a Anastasia e enviado pela Helena. Um rascunho por pessoa (indice unico parcial); o estado e quem impede mandar duas vezes.';
COMMENT ON COLUMN avisos.texto IS
  'CIFRADO na aplicacao. O recado como a gestao escreveu — sai byte a byte, o modelo nao reescreve.';
COMMENT ON COLUMN avisos.codigo IS
  'Handshake da previa, nao segredo: garante que nada sai sem alguem ter visto. O dono entra no WHERE junto.';
COMMENT ON COLUMN avisos.estado IS
  'RASCUNHO -> ENVIADO | CANCELADO. Nao existe leitura por codigo de aviso ENVIADO: e o estado que impede o reenvio.';
COMMENT ON TABLE avisos_destinatarios IS
  'Uma linha por vendedora. PREVISTO nasce no preparo (a previa gravada) e o envio o troca pelo resultado real, para a agente poder dizer quem NAO recebeu.';
