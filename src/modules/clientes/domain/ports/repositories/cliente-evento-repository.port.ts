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

export interface IClienteEventoRepository {
  /** As datas que o cliente tem hoje. Lista vazia e resultado legitimo. */
  listarDoCliente(clienteId: string): Promise<ClienteEvento[]>;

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
  ): Promise<ClienteEvento[]>;
}
