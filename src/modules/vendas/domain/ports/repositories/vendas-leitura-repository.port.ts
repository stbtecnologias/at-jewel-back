import type { StatusVenda } from '../../entities/enums';
import type {
  ComparativoVendedora,
  FiltroVenda,
  ResumoVendas,
  SerieMensalVendas,
  VendaResumo,
} from './venda-repository.port';

/**
 * AS QUATRO CONSULTAS DA TELA DE VENDAS — 25/09/2026.
 *
 * ==========================================================================
 * A TELA PASSA A LER A MOVIMENTACAO, E NAO A TABELA `vendas`.
 *
 * Decisao do Lucas. A copia de producao de 25/09 tem 1.388 documentos de
 * movimentacao — 1.287 VENDA e 101 DEVOLUCAO, de junho/2023 a setembro/2026,
 * R$ 66,2 milhoes, com cliente, vendedora e produto resolvidos em todos — e a
 * tabela `vendas` tem ZERO linhas. A tela mostrava "nenhuma venda" com tres
 * anos de historico no banco.
 *
 * POR QUE UMA PORTA NOVA, E NAO TROCAR O SQL DA ANTIGA: o `IVendaRepository`
 * tem 12 metodos, e os outros oito continuam servindo a escrita e a outras
 * telas. Separando, o caminho antigo fica inteiro e a troca vira a escolha de
 * qual repositorio cada use case injeta — reversivel numa linha.
 *
 * ESCOPO DELIBERADO: so a tela de Vendas. Analytics, Top produtos, metas e os
 * giros continuam lendo `vendas` e continuam vazios. Ver o levantamento de
 * 25/09 no vault.
 * ==========================================================================
 */
/** Uma peca da venda, como o modal de detalhe a mostra. */
export interface VendaDetalheItem {
  nItem: number;
  produtoId: string | null;
  codigoErp: string | null;
  descricao: string | null;
  categoria: string | null;
  quantidade: number;
  valorUnitario: number;
  /**
   * ZERADO EM TODA A BASE — medido em 22/12/2026: `desconto_valor` e zero nos
   * 56.566 itens e `valor_unitario_sem_desconto` e nulo em todos. Os campos
   * saem mesmo assim: o integrador ainda nao manda desconto, e quando mandar
   * a tela ja esta pronta para mostra-lo sem deploy nenhum dos dois lados.
   */
  descontoValor: number;
  valorUnitarioSemDesconto: number | null;
  /** `quantidade * valorUnitario`, somado pelo Postgres — ver `somaDosItens`. */
  valorTotalItem: number;
}

/**
 * Uma parcela da venda.
 *
 * NAO TEM DATA, e isso nao e omissao: `movimentacoes_pagamentos` guarda
 * `n_parcela`, forma, valor e `debito_credito`. Nenhuma coluna de vencimento
 * ou de pagamento existe. Da para dizer "10 parcelas de R$ 60.025,69", nunca
 * "vence em".
 */
export interface VendaDetalhePagamento {
  nParcela: number | null;
  /** Nulo quando a forma nao casa com `formas_pagamento` — o front degrada. */
  forma: string | null;
  valor: number;
}

/**
 * O DETALHE DE UM DOCUMENTO — 22/12/2026.
 *
 * ==========================================================================
 * A LISTAGEM MOSTRA A PECA DE MAIOR VALOR E UM CHIP `+3`. As outras nunca
 * saiam do banco, e nao havia como conferir o que entrou numa venda.
 *
 * A rota `GET /vendas/:id` ja existia e estava MORTA: lia a tabela `vendas`,
 * que tem zero linhas desde 25/09/2026, e respondia 404 para toda venda que a
 * tela conseguia listar. O detalhe passa a sair da movimentacao, como as
 * outras quatro consultas desta porta.
 *
 * O QUE NAO ESTA AQUI, e de proposito: custo, compra e margem da peca. Ver o
 * spec do repositorio — o teste do SELECT nominal e o que guarda essa porta.
 * ==========================================================================
 */
export interface VendaDetalhe {
  id: string;
  codigoErp: string | null;
  numero: number | null;
  dataVenda: Date;
  status: StatusVenda;
  ativo: boolean;
  operacao: string | null;
  empresa: string | null;
  clienteId: string | null;
  /** So o NOME. Telefone, e-mail e limite de credito nao saem por esta porta. */
  clienteNome: string | null;
  vendedoraId: string | null;
  vendedoraNome: string | null;
  valorTotal: number;
  descontoTotal: number;
  valorSemDesconto: number | null;
  /**
   * A soma de `quantidade * valor_unitario` das pecas, somada PELO POSTGRES.
   *
   * Somar em JS daria diferenca de centavo num documento de 462 itens com
   * preco de seis casas — e a tela usa exatamente essa comparacao para avisar
   * que a conta nao fecha. Um aviso falso seria pior que nenhum. Bate com
   * `valorTotal` em 8.649 dos 8.651 documentos (medido em 22/12/2026).
   */
  somaDosItens: number;
  itens: VendaDetalheItem[];
  pagamentos: VendaDetalhePagamento[];
}

export interface IVendasLeituraRepository {
  listar(filtros: FiltroVenda): Promise<VendaResumo[]>;

  /**
   * Um documento com as pecas e as parcelas.
   *
   * `vendedoraIds` e o RECORTE DE EQUIPE, o mesmo da listagem. Quando vem
   * preenchido, o documento so sai se a vendedora dele estiver na lista;
   * quem esta fora recebe `null`, e a rota responde 404. Nao 403: dizer
   * "existe, mas nao e sua" ja conta uma venda que ela nao podia ver.
   */
  detalhe(id: string, vendedoraIds?: string[]): Promise<VendaDetalhe | null>;
  resumoAgregado(filtros: FiltroVenda): Promise<ResumoVendas>;
  comparativoPorVendedora(filtros: FiltroVenda): Promise<ComparativoVendedora[]>;
  serieMensal(
    filtros: FiltroVenda,
    janela: { de: Date; ate: Date },
  ): Promise<SerieMensalVendas>;

  /**
   * As empresas ATIVAS do grupo — as opcoes do filtro da tela.
   *
   * TODAS, inclusive as que nunca venderam: empresa ausente da lista parece
   * empresa que nao existe, e "a AT HOME vendeu alguma coisa?" so tem
   * resposta se der para seleciona-la e ver a tela vazia.
   */
  empresasDoGrupo(): Promise<{ id: string; nome: string }[]>;
}

export const VENDAS_LEITURA_REPOSITORY = Symbol('IVendasLeituraRepository');
