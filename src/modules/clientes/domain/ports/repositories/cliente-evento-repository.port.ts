/**
 * AS DATAS DO CLIENTE — RF20, a porta.
 *
 * Tabela rasa de proposito: uma linha por data, sem catalogo de tipos. Foi a
 * decisao do Lucas em 18/12 — uma tabela de tipos com DOIS tipos seria um
 * join para ler um rotulo.
 *
 * Por isso aqui nao ha classe de entidade: nao ha invariante para guardar nem
 * comportamento para pendurar. A regra que existe — o zero do Delphi nao vira
 * linha — mora no caso de uso, junto com a contagem que vai ao log.
 */

/** Uma data pessoal do cliente, como ela vive na tabela. */
export interface ClienteEvento {
  /**
   * O idErp do TIPO no Safira. E POR ELE que a linha se casa — o codigo
   * abaixo e rotulo e pode ser renomeado, o id nao.
   */
  tipoIdErp: string;
  /** O rotulo legivel: 'ANIVER', 'CASAMENTO'. */
  tipoCodigoErp: string | null;
  /**
   * O DIA, 'YYYY-MM-DD'. String e nao `Date`, e isso e decisao de desenho.
   *
   * Aniversario nao tem hora nem fuso: 14 de marco e 14 de marco em Sao Paulo
   * e em Tokyo. Carregar um `Date` obrigaria a escolher um instante que nao
   * existe, e e exatamente dessa escolha que nasce o aniversario que anda um
   * dia. A coluna e `date`, o DTO recebe ISO, e no meio o dia viaja inteiro.
   */
  data: string;
  ativo: boolean;
}

/**
 * A data COMO ELA SAI, com o uuid da linha — 21/12/2026.
 *
 * O id nao entra no `ClienteEvento` de cima porque ali ele seria mentira: na
 * ESCRITA a linha ainda nao existe e nao tem uuid. Na leitura existe, e e ele
 * que o `DELETE /clientes/:id/eventos/:eventoId` recebe de volta.
 *
 * Nasceu de uma pergunta dele: *"mas nao pode apagar pelo o uuid?"*. Na
 * primeira versao nao podia — o GET nao devolvia o uuid, entao nao havia como
 * nomear a linha a apagar.
 */
export interface ClienteEventoComId extends ClienteEvento {
  readonly id: string;
}

export interface IClienteEventoRepository {
  /** As datas que o cliente tem hoje. Lista vazia e resultado legitimo. */
  listarDoCliente(clienteId: string): Promise<ClienteEventoComId[]>;

  /**
   * SUBSTITUI a lista inteira do cliente, numa transacao so.
   *
   * Apaga as que existem e grava as que vieram, como o `PUT /movimentacoes`
   * faz com itens e pagamentos. Numa transacao porque meia substituicao e
   * pior que nenhuma: deixaria o cliente sem as antigas e sem as novas.
   *
   * Devolve o que ficou gravado — o integrador confere o que guardamos
   * contra o que mandou, como no desconto.
   */
  substituir(
    clienteId: string,
    eventos: ClienteEvento[],
  ): Promise<ClienteEventoComId[]>;

  /**
   * Apaga TODAS as datas do cliente — 21/12/2026.
   *
   * O mesmo efeito de `substituir(id, [])`, que ja existia; o que faltava era
   * o verbo. *"vai ter que mandar vazio so para apagar..???"* — ia.
   */
  apagarDoCliente(clienteId: string): Promise<void>;

  /**
   * Apaga UMA data, pelo uuid DELA.
   *
   * Devolve se alguma linha saiu: e o que permite ao caso de uso responder
   * 404 quando o tipo nao tinha linha nenhuma. Sem isso, apagar o que nao
   * existe devolveria 204 e quem chamou acreditaria ter apagado algo.
   *
   * O CLIENTE VAI NO FILTRO JUNTO COM O ID. O uuid sozinho ja seria unico,
   * mas a rota promete apagar uma data DAQUELE cliente: sem ele, um id
   * adivinhado apagaria data de outra pessoa.
   */
  apagarUm(clienteId: string, eventoId: string): Promise<boolean>;
}
