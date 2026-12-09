/**
 * ===========================================================================
 * A AGENDA E DA PESSOA — 08/12/2026, migracao 83.
 *
 * Antes desta porta, compromisso era interacao de atendimento, e atendimento
 * exige cliente. Dai o lead nao poder, o fornecedor nao poder, a feira nao
 * poder. Em tres meses a agenda nao recebeu UMA linha (2.112 interacoes, zero
 * com `combinado_em`, medido em 08/12 na copia de 17/11).
 *
 * Aqui o compromisso existe por si: o COM QUEM e opcional.
 * ===========================================================================
 */

/** O que o compromisso E. Lista fechada, `varchar` + CHECK no banco. */
export type TipoCompromisso =
  | 'VISITA'
  | 'TELEFONEMA'
  | 'REUNIAO'
  | 'ENTREGA'
  | 'FEIRA';

/**
 * MARCADO -> CONCLUIDO | CANCELADO | PERDIDO.
 *
 * `PERDIDO` e o compromisso que o processo ficou fora do ar tempo demais para
 * avisar. Nao sai da listagem — compromisso que some calado e a falha que isto
 * existe para evitar (a mesma razao do `EstadoLembrete`).
 */
export type EstadoCompromisso =
  | 'MARCADO'
  | 'CONCLUIDO'
  | 'CANCELADO'
  | 'PERDIDO';

/**
 * Por onde ela pediu — e por onde o toque volta.
 *
 * NAO se deduz do dono: quem acumula vendedora e gestao e sempre `USUARIO`, e
 * deduzir mandava o aviso pelo numero errado. E a licao da migracao 80.
 */
export type CanalDoCompromisso = 'HELENA' | 'ANASTASIA';

/**
 * O dono, EXCLUSIVO (XOR no banco: `ck_compromissos_um_dono`).
 *
 * HOJE A APLICACAO SO GRAVA `VENDEDORA`, inclusive quando a pessoa tem login
 * de painel: a agenda e da vendedora, e o `donoNoWhere` liga os dois chapeus
 * na LEITURA, por `vendedoras.admin_user_id`. (Nos lembretes e o contrario —
 * la quem tem login grava como USUARIO desde a migracao 79.)
 *
 * `USUARIO` fica aqui porque a leitura o aceita e porque a gestora marcando
 * para si mesma e o proximo passo previsto. O CHECK so garante que o
 * resultado nunca seja ambiguo.
 */
export type DonoDoCompromisso =
  | { tipo: 'USUARIO'; id: string }
  | { tipo: 'VENDEDORA'; id: string };

/**
 * COM QUEM — e o `NINGUEM` nao e ausencia de dado, e um caso legitimo:
 * "feira em Sao Paulo", "banco as 10h".
 *
 * `TEXTO` e o nome que nao casou com cadastro nenhum ("o contador"). Guardar o
 * nome SEMPRE em `com_quem_texto`, inclusive quando ha id, e o que faz a
 * agenda continuar legivel se o cadastro sair (as FKs sao ON DELETE SET NULL).
 */
export type ComQuem =
  | { tipo: 'CLIENTE'; id: string; nome: string }
  | { tipo: 'LEAD'; id: string; nome: string }
  | { tipo: 'FORNECEDOR'; id: string; nome: string; lugar: string | null }
  | { tipo: 'TEXTO'; nome: string }
  | { tipo: 'NINGUEM' };

export interface MarcarCompromissoInput {
  dono: DonoDoCompromisso;
  canal: CanalDoCompromisso;
  tipo: TipoCompromisso;
  quando: Date;
  comQuem: ComQuem;
  assunto: string | null;
  lugar: string | null;
  /** Nulo quando a hora do toque ja passou: nao se toca no vazio. */
  notificarEm: Date | null;
  /**
   * Nulo quando ha `atendimentoId` — ai a cobranca e a interacao COBRANCA do
   * atendimento, e so existe UMA (`ck_compromissos_cobranca_nao_duplica`) —
   * e nulo tambem quando nao ha com quem: feira nao tem a quem perguntar.
   */
  cobrarEm: Date | null;
  atendimentoId: string | null;
  criadoPor: string | null;
}

export interface Compromisso {
  id: string;
  tipo: TipoCompromisso;
  quando: Date;
  comQuem: ComQuem;
  assunto: string | null;
  lugar: string | null;
  estado: EstadoCompromisso;
}

/**
 * O QUE A AGENDA LE — o compromisso mais a OCASIAO do atendimento.
 *
 * A ocasiao ("noivado", "aniversario") nao e coluna daqui: ela pertence ao
 * atendimento, e so existe quando o com quem e um cliente. Ela entra porque a
 * agenda da vendedora ja a mostrava antes desta tabela existir, e tirar
 * empobreceria a resposta dela sem ninguem pedir.
 *
 * NAO esta no `Compromisso`: quem acabou de MARCAR nao tem o que fazer com ela,
 * e um campo que vem nulo pela metade do codigo ensina a desconfiar do tipo.
 */
export interface CompromissoNaAgenda extends Compromisso {
  ocasiao: string | null;
  /**
   * O atendimento atras, quando ha — e quem le a agenda PRECISA dele.
   *
   * Nao e enfeite: remarcar uma linha com atendimento tem de mover tambem as
   * interacoes dele (e o lembrete e a cobranca que ela de fato recebe), e
   * cancelar tem de expirar as duas. Sem este campo, quem remarca nao tem como
   * saber que existe um aviso velho para mover.
   */
  atendimentoId: string | null;
}

/** O que a gestao le: o mesmo, mais de quem e. */
export interface CompromissoDeVendedora extends CompromissoNaAgenda {
  vendedoraId: string;
  vendedoraNome: string;
}

/**
 * A forma que o RELOGIO ve — a unica que carrega o dono e o canal, porque e
 * ela que decide para quem e por onde mandar.
 */
export interface CompromissoVencido {
  id: string;
  dono: DonoDoCompromisso;
  canal: CanalDoCompromisso;
  tipo: TipoCompromisso;
  quando: Date;
  comQuemNome: string | null;
  assunto: string | null;
  lugar: string | null;
}

/**
 * ===========================================================================
 * NAO EXISTE LEITURA DA PESSOA SEM DONO, e essa e a barreira.
 *
 * Todo metodo da pessoa recebe `dono` e ele entra no WHERE — nao num `if`
 * depois. Nao ha `listarTodos` nem `buscarPorId` solto. A razao esta na
 * auditoria de 30/09/2026: quatro achados daquele dia eram a mesma forma de
 * erro, recorte aplicado num caminho e esquecido no vizinho. Um filtro que
 * precisa ser lembrado sera esquecido; um metodo que nao existe, nao.
 *
 * TRES EXCECOES, e cada uma devolve tipo PROPRIO para nao se confundir com a
 * leitura da pessoa: `aTocar` e `aCobrar`, que sao do relogio e nao tem
 * usuario, e `listarDeVendedoras`, que e a leitura da GESTAO — e onde o
 * recorte da gerente entra como CONJUNTO (`null` e a loja inteira, a mesma
 * convencao do `recorteDeVendedoras`).
 * ===========================================================================
 */
export interface ICompromissosRepository {
  marcar(input: MarcarCompromissoInput): Promise<Compromisso>;

  /** A agenda DELA, no periodo, do mais proximo para o mais distante. */
  listarDoDono(
    dono: DonoDoCompromisso,
    de: Date,
    ate: Date,
  ): Promise<CompromissoNaAgenda[]>;

  /** `null` e a loja inteira; a lista e a equipe da gerente. */
  listarDeVendedoras(
    ids: string[] | null,
    de: Date,
    ate: Date,
  ): Promise<CompromissoDeVendedora[]>;
  /**
   * O compromisso MARCADO daquele atendimento, se houver.
   *
   * Existe para "marca a Rosangela amanha as 15h" dito duas vezes corrigir o
   * horario em vez de deixar duas linhas na agenda — a mesma regra que o
   * reagendar ja aplica do lado das interacoes. So o caminho do cliente a usa,
   * que e de onde ela vem.
   */
  buscarAbertoDoAtendimento(
    atendimentoId: string,
  ): Promise<{ id: string } | null>;


  /** Quantos MARCADOS o dono tem. Serve ao teto. */
  contarMarcados(dono: DonoDoCompromisso, desde: Date): Promise<number>;

  /**
   * Muda a hora, e com ela o toque e a cobranca — que sao derivados dela.
   *
   * RECEBE OS TRES INSTANTES, e nao so `quando`: a conta dos 15 e dos 60
   * minutos e regra de negocio e mora no caso de uso. O repositorio que a
   * refizesse passaria a ter uma segunda copia dela, e as duas divergiriam no
   * dia em que uma mudasse.
   *
   * Zera `notificado_em` e `cobrado_em`: remarcado e compromisso que ainda vai
   * tocar. `false` quando o id nao e do dono ou ja esta fechado.
   */
  remarcar(
    id: string,
    dono: DonoDoCompromisso,
    quando: Date,
    notificarEm: Date | null,
    cobrarEm: Date | null,
    /**
     * O QUE MUDOU ALEM DA HORA, quando mudou.
     *
     * Existe porque remarcar nao e so mover: "na verdade e so um telefonema,
     * deixa 16h" muda tipo, assunto e lugar na mesma frase. Sem isto a linha
     * ficava VISITA com o lugar antigo enquanto a agente confirmava
     * "telefonema" — duas respostas opostas sobre o mesmo compromisso.
     *
     * AUSENTE quando so a hora muda, que e o caso do `remarcar_compromisso`
     * da conversa: ali ela diz "adia a Rosangela para sexta" e nada mais.
     */
    dados?: {
      tipo: TipoCompromisso;
      assunto: string | null;
      lugar: string | null;
    },
  ): Promise<boolean>;

  /** Cancela. Mesmo contrato do `remarcar` quanto ao `false`. */
  cancelar(id: string, dono: DonoDoCompromisso): Promise<boolean>;

  /** Quem tem toque vencido, mais atrasado primeiro. Pergunta do relogio. */
  aTocar(agora: Date, limite: number): Promise<CompromissoVencido[]>;

  /** Quem tem cobranca vencida. So os que tem `cobrar_em`. */
  aCobrar(agora: Date, limite: number): Promise<CompromissoVencido[]>;

  marcarTocado(id: string): Promise<void>;
  marcarCobrado(id: string): Promise<void>;

  /** Fecha num estado terminal. Sem dono: quem chama e o relogio. */
  fechar(
    id: string,
    estado: 'CONCLUIDO' | 'PERDIDO',
    relato?: string | null,
  ): Promise<void>;
}
