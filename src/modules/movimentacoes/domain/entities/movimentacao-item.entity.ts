import { paraCentavos } from '../../../../shared/dinheiro/centavos';

/**
 * Linha do documento do ERP — `MovimentacaoProduto` do lado de la.
 *
 * ==========================================================================
 * `idErp` AQUI NAO E IDENTIDADE.
 *
 * O campo `id_mesti` do Safira REPETE em todas as linhas da mesma
 * movimentacao: no dump de 03/09/2026, a movimentacao 1354219 tem sete itens,
 * todos com `id_mesti: 1354219`. Ele e o id do DOCUMENTO, nao o da linha.
 *
 * A chave natural e (movimentacao, nItem) — e e ela que esta no UNIQUE da
 * migracao 46. `idErp` fica como atributo, para conferencia com o Alessandro.
 * ==========================================================================
 *
 * O DESCONTO CHEGOU EM 18/12/2026, e desmentiu o que estava escrito aqui.
 *
 * ==========================================================================
 * Ate entao: "SEM CAMPO DE DESCONTO, ao contrario de `itens_venda`: o ERP nao
 * manda um" — e era verdade medida (a soma dos itens batia o cabecalho nas 24
 * movimentacoes do dump, e depois em 1.287 de 1.287 documentos).
 *
 * O integrador passou a mandar o desconto, e a API recebe `descontoValor` e
 * `valorUnitarioSemDesconto` — a grafia da casa, padronizada com ele. O
 * `valorUnitario` CONTINUA SENDO O LIQUIDO, entao nada do que a casa le mudou:
 * os dois campos novos acrescentam o que nao existia.
 *
 * `descontoValor` E POR UNIDADE, nao da linha. No item 2 do payload de 18/12,
 * 17.030 − 15.327 = 1.703 com quantidade DOIS — o desconto da linha e 3.406.
 * Quem for somar desconto por documento multiplica pela quantidade.
 * ==========================================================================
 */
export interface MovimentacaoItemProps {
  id?: string;
  nItem: number;
  idErp?: string | null;
  produtoId?: string | null;
  produtoIdErp?: string | null;
  quantidade: number;
  valorUnitario: number;
  descontoValor?: number | null;
  valorUnitarioSemDesconto?: number | null;
  ativo?: boolean;
}

export class MovimentacaoItem {
  readonly id: string | undefined;
  readonly nItem: number;
  readonly idErp: string | null;
  readonly produtoId: string | null;
  readonly produtoIdErp: string | null;
  readonly quantidade: number;
  readonly valorUnitario: number;
  readonly descontoValor: number | null;
  readonly valorUnitarioSemDesconto: number | null;
  readonly ativo: boolean;

  private constructor(props: MovimentacaoItemProps) {
    this.id = props.id;
    this.nItem = props.nItem;
    this.idErp = props.idErp ?? null;
    this.produtoId = props.produtoId ?? null;
    this.produtoIdErp = props.produtoIdErp ?? null;
    this.quantidade = props.quantidade;
    this.valorUnitario = props.valorUnitario;
    this.descontoValor = props.descontoValor ?? null;
    this.valorUnitarioSemDesconto = props.valorUnitarioSemDesconto ?? null;
    this.ativo = props.ativo ?? true;
  }

  static create(props: MovimentacaoItemProps): MovimentacaoItem {
    return new MovimentacaoItem(props);
  }

  /**
   * Total da linha. Nao e coluna: e derivavel e nao chega do ERP.
   *
   * Arredondado ao centavo. `quantidade` e DECIMAL(10,4) — joia vendida por
   * peso existe —, entao o produto pode cair entre centavos, e somar linhas
   * assim acumularia ruido no total do documento.
   */
  get total(): number {
    return paraCentavos(this.quantidade * this.valorUnitario) / 100;
  }

  toPublic(): Record<string, unknown> {
    return {
      id: this.id,
      nItem: this.nItem,
      idErpItem: this.idErp,
      produtoId: this.produtoId,
      // `produtoIdErp` fica so no banco — ver `Movimentacao.toPublic`.
      quantidade: this.quantidade,
      valorUnitario: this.valorUnitario,
      // SAEM MESMO QUANDO NULOS: o integrador confere o que gravamos contra o
      // que mandou, e campo que some da resposta parece campo ignorado.
      descontoValor: this.descontoValor,
      valorUnitarioSemDesconto: this.valorUnitarioSemDesconto,
      total: this.total,
      ativo: this.ativo,
    };
  }
}
