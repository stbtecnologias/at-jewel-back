-- ===========================================================================
-- O COMPROMISSO E DELA, E NAO DO CLIENTE — 08/12/2026.
--
-- Pedido do Lucas, em tres correcoes seguidas no mesmo dia. A ultima e a que
-- decide esta tabela:
--
--   "mas o agendar pode ser tipo.. agendar uma visita ao fornecedor X.. entao
--    nao precisa de cadastro"
--
-- Se o compromisso pode ser com um fornecedor, ele nao e do cliente: e DELA.
--
-- ---------------------------------------------------------------------------
-- A MEDICAO QUE JUSTIFICA UMA TABELA NOVA EM VEZ DE UM REMENDO.
--
-- A agenda ja existia: compromisso era uma interacao de atendimento com
-- `combinado_em` preenchido. Em 08/12/2026, na copia de producao de 17/11:
--
--   2.112 interacoes em 224 atendimentos, e ZERO com `combinado_em`.
--
-- Tres meses, nenhum compromisso. Nao e coincidencia — `atendimentos.cliente_id`
-- e NOT NULL, entao a agenda so aceitava cliente da carteira, e nem sabia dizer
-- se o compromisso era visita, telefonema ou cafe. O que sobrou para as
-- vendedoras foi o LEMBRETE, que aceita qualquer assunto e que, por desenho,
-- ninguem mais ve. A agenda da pessoa ficou partida em duas, e a metade que
-- funcionava era invisivel para a gestao.
--
-- POR ISSO NAO HA BACKFILL: nao existe agenda antiga para trazer.
-- ---------------------------------------------------------------------------
--
-- `varchar` + CHECK EM VEZ DE ENUM DO POSTGRES, como em `lembretes` (73, 79,
-- 80) e ao contrario de `atendimento_interacoes`. A lista de tipos vai crescer
-- quando a casa inventar um compromisso novo, e `ALTER TYPE ... ADD VALUE` nao
-- volta atras: valor de enum nao se remove. Um CHECK se reescreve numa linha.
--
-- O DONO E EXCLUSIVO (XOR), e nao "pelo menos um": e a invariante da migracao
-- 79, pela mesma razao escrita la — dois uuid de tabelas diferentes na mesma
-- lista juntariam duas pessoas, e aqui o conteudo e pessoal. Quem tem login
-- vinculado grava como USUARIO mesmo falando pela Helena: uma pessoa, uma
-- agenda.
--
-- O CANAL E PERGUNTA SEPARADA DE "DE QUEM E" — licao da migracao 80. O aviso
-- volta por onde ela pediu, e nao pelo tipo do dono: quem acumula os dois
-- papeis e sempre USUARIO, e o toque sairia pelo numero errado (na Aline Pinho,
-- em outro aparelho).
-- ===========================================================================

CREATE TABLE IF NOT EXISTS compromissos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  --- ======================================================================
  --- O DONO. CASCADE, e nao SET NULL: o compromisso e da PESSOA, e sem ela
  --- nao ha para quem tocar nem quem o liste. Linha orfa seria compromisso
  --- que nunca toca e que ninguem alcanca — a mesma razao do `lembretes`.
  --- ======================================================================
  admin_user_id   uuid REFERENCES admin_users(id) ON DELETE CASCADE,
  vendedora_id    uuid REFERENCES vendedoras(id)  ON DELETE CASCADE,

  --- Por onde ela pediu — e por onde o toque volta. Ver a 80.
  canal           varchar(20) NOT NULL,

  --- VISITA | TELEFONEMA | REUNIAO | ENTREGA | FEIRA.
  tipo            varchar(20) NOT NULL,

  --- A hora DO COMPROMISSO (o papel do `combinado_em` da interacao), nao a do
  --- aviso. Com fuso, como todo instante do sistema.
  quando          timestamptz NOT NULL,

  --- ======================================================================
  --- COM QUEM — no maximo um dos tres, e os tres opcionais.
  ---
  --- SET NULL, e nao CASCADE: cliente removido nao apaga o compromisso dela.
  --- A visita aconteceu (ou vai acontecer) de todo modo, e o `com_quem_texto`
  --- sozinho ainda diz a ela do que se trata. Apagar a linha seria reescrever
  --- a agenda de alguem por causa de um cadastro.
  --- ======================================================================
  cliente_id      uuid REFERENCES clientes(id)     ON DELETE SET NULL,
  lead_id         uuid REFERENCES leads(id)        ON DELETE SET NULL,
  fornecedor_id   uuid REFERENCES fornecedores(id) ON DELETE SET NULL,

  --- Quando nao e nenhum dos tres: "o contador", "a grafica". E tambem a
  --- copia do nome na hora de marcar, para a agenda nao emudecer se o
  --- cadastro sair.
  com_quem_texto  varchar(120),

  --- [ENCRYPTED] Sobre o que e o compromisso, cifrado pelo transformer da
  --- aplicacao (AES-256-GCM, o mesmo de `atendimento_interacoes.relato` e de
  --- `lembretes.texto`). Cifrado porque carrega intencao de cliente: "fechar o
  --- colar de safira" diz mais sobre a venda do que o nome dele.
  assunto         text,

  --- Onde. Texto, e nao endereco normalizado: visita e "no escritorio dela"
  --- com a mesma frequencia que e uma rua. Quando o com quem e fornecedor,
  --- nasce preenchido do cadastro — sao 125 com endereco completo.
  lugar           varchar(200),

  --- MARCADO -> CONCLUIDO | CANCELADO | PERDIDO.
  --- `PERDIDO` e o compromisso que o processo ficou fora do ar tempo demais
  --- para avisar. Ele NAO sai da listagem, pela razao escrita no `lembretes`:
  --- compromisso que desaparece calado e a falha que isto existe para evitar.
  estado          varchar(20) NOT NULL DEFAULT 'MARCADO',

  --- O toque, 15 minutos antes. NULO quando a hora ja passou no momento de
  --- marcar: compromisso no passado se registra, mas nao toca retroativamente.
  notificar_em    timestamptz,
  notificado_em   timestamptz,

  --- ======================================================================
  --- A COBRANCA DO RELATO — e a regra de so existir UMA.
  ---
  --- Quando ha `atendimento_id`, quem cobra e a interacao COBRANCA do
  --- atendimento, que e o gancho que o canal interno ja usa para fechar a
  --- pendencia quando ela responde. Duas cobrancas seriam duas mensagens
  --- perguntando a mesma coisa, e o CHECK abaixo torna isso impossivel em vez
  --- de confiar em quem escreve o INSERT.
  ---
  --- E so ganha cobranca quem tem COM QUEM: feira e banco nao tem a quem
  --- perguntar como foi.
  --- ======================================================================
  cobrar_em       timestamptz,
  cobrado_em      timestamptz,

  --- [ENCRYPTED] O que ela contou depois. Mesma razao do `assunto`.
  relato          text,

  --- O elo com a maquina do cliente, quando ha cliente.
  atendimento_id  uuid REFERENCES atendimentos(id) ON DELETE SET NULL,

  --- Quem marcou. Compromisso que o ADM marcou e compromisso que ela marcou
  --- contam historias diferentes, e daqui a um mes ninguem lembra qual foi
  --- qual — e a mesma razao da NOTA na linha do tempo.
  criado_por      uuid REFERENCES admin_users(id) ON DELETE SET NULL,

  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT ck_compromissos_um_dono
    CHECK ((admin_user_id IS NULL) <> (vendedora_id IS NULL)),

  CONSTRAINT ck_compromissos_canal
    CHECK (canal IN ('HELENA', 'ANASTASIA')),

  CONSTRAINT ck_compromissos_tipo
    CHECK (tipo IN ('VISITA', 'TELEFONEMA', 'REUNIAO', 'ENTREGA', 'FEIRA')),

  CONSTRAINT ck_compromissos_estado
    CHECK (estado IN ('MARCADO', 'CONCLUIDO', 'CANCELADO', 'PERDIDO')),

  CONSTRAINT ck_compromissos_um_com_quem
    CHECK (
      (CASE WHEN cliente_id    IS NOT NULL THEN 1 ELSE 0 END
     + CASE WHEN lead_id       IS NOT NULL THEN 1 ELSE 0 END
     + CASE WHEN fornecedor_id IS NOT NULL THEN 1 ELSE 0 END) <= 1
    ),

  CONSTRAINT ck_compromissos_cobranca_nao_duplica
    CHECK (atendimento_id IS NULL OR cobrar_em IS NULL)
);

--- A leitura do RELOGIO: "quem toca agora?". Como no `lembretes`, e a unica
--- familia de consulta que nao filtra por dono — e por isso e a mais estreita
--- possivel.
CREATE INDEX IF NOT EXISTS idx_compromissos_a_tocar
  ON compromissos (notificar_em)
  WHERE estado = 'MARCADO' AND notificado_em IS NULL;

CREATE INDEX IF NOT EXISTS idx_compromissos_a_cobrar
  ON compromissos (cobrar_em)
  WHERE estado = 'MARCADO' AND cobrar_em IS NOT NULL AND cobrado_em IS NULL;

--- A leitura da PESSOA: "o que eu tenho hoje?". Sempre com o dono na frente.
CREATE INDEX IF NOT EXISTS idx_compromissos_da_vendedora
  ON compromissos (vendedora_id, quando);

CREATE INDEX IF NOT EXISTS idx_compromissos_do_usuario
  ON compromissos (admin_user_id, quando);

--- A leitura da GESTAO: a equipe inteira num periodo. Diferente das duas de
--- cima — aqui o recorte e um CONJUNTO de vendedoras, e a ordem e o tempo.
CREATE INDEX IF NOT EXISTS idx_compromissos_da_equipe
  ON compromissos (quando, vendedora_id)
  WHERE estado = 'MARCADO';

COMMENT ON TABLE compromissos IS
  'A agenda de trabalho de uma pessoa: visita, telefonema, reuniao, entrega ou feira, com cliente, lead, fornecedor ou ninguem. O que e pessoal nao entra aqui — fica em `lembretes`, que e invisivel para a gestao. Esta e visivel: ela ve a dela, a gerente ve a da equipe dela, a administracao ve todas.';
COMMENT ON COLUMN compromissos.assunto IS
  'CIFRADO na aplicacao. Carrega intencao de cliente.';
COMMENT ON COLUMN compromissos.relato IS
  'CIFRADO na aplicacao. O que ela contou depois.';
COMMENT ON COLUMN compromissos.cobrar_em IS
  'Nulo quando ha atendimento_id: a cobranca e a da interacao COBRANCA, e so existe UMA. Nulo tambem quando nao ha com quem — feira nao tem a quem perguntar como foi.';
COMMENT ON COLUMN compromissos.canal IS
  'Por onde ela pediu, e por onde o toque volta. NAO se deduz do dono — licao da migracao 80.';
