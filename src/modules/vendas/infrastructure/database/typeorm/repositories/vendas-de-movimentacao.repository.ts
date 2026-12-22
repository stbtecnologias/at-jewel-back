import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
// A REGRA MORA NO SHARED DESDE 01/10 — o Analytics passou a ler a movimentacao
// tambem, e duas copias do que decide a receita divergiriam.
import {
  EMPRESAS_DO_GRUPO,
  STATUS_DE_MOVIMENTACAO as STATUS_SQL,
  ehConsignacao,
  ehDevolucao,
  ehVenda,
  formaPagamentoDe,
  totalVendido,
} from '../../../../../../shared/database/sql/movimentacao-como-venda';
import { FUSO_DA_LOJA } from '../../../../../../shared/erp/data-do-erp';
import type { StatusVenda } from '../../../../domain/entities/enums';
import type {
  ComparativoVendedora,
  FiltroVenda,
  ResumoVendas,
  SerieMensalVendas,
  VendaResumo,
} from '../../../../domain/ports/repositories/venda-repository.port';
import type {
  IVendasLeituraRepository,
  VendaDetalhe,
} from '../../../../domain/ports/repositories/vendas-leitura-repository.port';

const LIMIT_PADRAO = 50;
const LIMIT_MAXIMO = 200;

/**
 * A tela de Vendas lida da MOVIMENTACAO. Ver a porta para a decisao de 25/09.
 *
 * ==========================================================================
 * O STATUS E DERIVADO, E OS TRES SAO DE VERDADE.
 *
 *   saida  + ativo   -> concluida
 *   entrada + ativo  -> devolvida   (a devolucao de venda)
 *   ativo = false    -> cancelada   (e como o ERP cancela: reenvio com false)
 *
 * `pendente` nao existe: a movimentacao so nasce depois de o fato acontecer.
 *
 * DEVOLVIDA VIRA LINHA NA LISTA — decisao do Lucas, "ter o registro" — e
 * ABATE NA RECEITA, nos tres lugares: resumo, comparativo e serie mensal.
 *
 * ==========================================================================
 * O ABATIMENTO NAO E PREFERENCIA CONTABIL: E ALINHAMENTO COM O WHATSAPP.
 *
 * A ferramenta da Anastasia (commit 34bc8c3, da manha de 25/09) ja descontava
 * a devolucao. Com a tela somando so as saidas, a MESMA pergunta teria duas
 * respostas: R$ 1.213.806,50 na tela e R$ 934.126,50 no WhatsApp, para agosto
 * de 2026. Decisao do Lucas ao ver a divergencia:
 *
 *   "front e o whats devem estar alinhados.. sem informacoes divergentes"
 *
 * Duas respostas para a mesma pergunta e pior que qualquer uma das duas.
 * ==========================================================================
 *
 * A CONTAGEM continua sendo so das vendas — 20 vendas, e nao 26. As 6
 * devolucoes aparecem no `porStatus` e como linha, entao da para reconciliar
 * o numero na propria tela.
 *
 * NAO PRECISOU DE MIGRACAO: o read-model devolve texto, e `status_venda` (o
 * enum do banco) nao e usado aqui.
 * ==========================================================================
 *
 * A FORMA DE PAGAMENTO VEM PELO `_id_erp`, E ISSO E UM CONTORNO.
 *
 * `movimentacoes_pagamentos.forma_pagamento_id` esta NULO nas 1.730 parcelas —
 * a ingestao nao resolve essa ponta, e e um defeito nosso, pequeno e separado.
 * Mas o dado esta la: o integrador manda o NOSSO uuid dentro do campo
 * `forma_pagamento_id_erp`, e os 15 valores distintos casam todos com
 * `formas_pagamento`. Entao o JOIN e por ele.
 *
 * QUANDO A INGESTAO FOR CORRIGIDA, este COALESCE continua certo — ele ja
 * prefere o id resolvido.
 *
 * E O NOME VEM DA TABELA, e nao do enum de oito valores da tela: sao 31 formas
 * reais (Promissoria, Boleto, Cheque, Stone, Rede, Cielo, Bradesco 467308...).
 * Decisao do Lucas: "coloque o que nos temos na tabela".
 */
@Injectable()
export class VendasDeMovimentacaoRepository implements IVendasLeituraRepository {
  constructor(
    @InjectDataSource()
    private readonly ds: DataSource,
  ) {}

  /**
   * As condicoes comuns as quatro consultas.
   *
   * O STATUS E FILTRADO PELO TEXTO DERIVADO, e nao por uma coluna: e a unica
   * forma de a tela continuar mandando `status=concluida` e funcionar.
   */
  private filtro(
    f: FiltroVenda,
    params: unknown[],
  ): { where: string; joinPagamento: string } {
    const conds: string[] = [];

    if (f.dataDe) {
      params.push(f.dataDe);
      conds.push(`m.data_movimentacao >= $${params.length}`);
    }
    if (f.dataAte) {
      params.push(f.dataAte);
      conds.push(`m.data_movimentacao <= $${params.length}`);
    }
    if (f.clienteId) {
      params.push(f.clienteId);
      conds.push(`m.cliente_id = $${params.length}`);
    }
    if (f.vendedoraId?.length) {
      params.push(f.vendedoraId);
      conds.push(`m.vendedora_id = ANY($${params.length}::uuid[])`);
    }
    // A EMPRESA DO GRUPO — 02/10/2026. Ausente = todas, somadas como sempre.
    if (f.empresaId?.length) {
      params.push(f.empresaId);
      conds.push(`m.empresa_id = ANY($${params.length}::uuid[])`);
    }
    if (f.status?.length) {
      params.push(f.status);
      conds.push(`${STATUS_SQL} = ANY($${params.length}::text[])`);
    }

    let joinPagamento = '';
    if (f.formaPagamento?.length) {
      params.push(f.formaPagamento);
      // EXISTS e nao JOIN: a venda com tres parcelas em Boleto apareceria tres
      // vezes na lista, e o valor seria somado tres vezes no resumo.
      joinPagamento = `
        AND EXISTS (
          SELECT 1
            FROM movimentacoes_pagamentos mp
            LEFT JOIN formas_pagamento fp
              ON fp.id = ${formaPagamentoDe('mp')}
           WHERE mp.movimentacao_id = m.id
             AND mp.ativo
             AND fp.nome = ANY($${params.length}::text[])
        )`;
    }

    return {
      where: conds.length ? `AND ${conds.join(' AND ')}` : '',
      joinPagamento,
    };
  }

  /** As opcoes do filtro de empresa — ver `EMPRESAS_DO_GRUPO`. */
  async empresasDoGrupo(): Promise<{ id: string; nome: string }[]> {
    return this.ds.query<{ id: string; nome: string }[]>(EMPRESAS_DO_GRUPO);
  }

  async listar(filtros: FiltroVenda): Promise<VendaResumo[]> {
    const params: unknown[] = [];
    const { where, joinPagamento } = this.filtro(filtros, params);


    params.push(Math.min(filtros.limit ?? LIMIT_PADRAO, LIMIT_MAXIMO));
    const iLimit = params.length;
    params.push(filtros.offset ?? 0);
    const iOffset = params.length;

    const linhas = await this.ds.query<LinhaListagem[]>(
      `
      SELECT
        m.id,
        m.id_erp                                   AS codigo_erp,
        m.cliente_id,
        m.vendedora_id,
        vd.nome                                    AS vendedora_nome,
        m.data_movimentacao                        AS data_venda,
        m.valor                                    AS valor_bruto,
        m.valor                                    AS valor_total,
        ${STATUS_SQL}                              AS status,
        m.ativo,
        prin.rotulo                                AS produto_principal,
        COALESCE(qi.qtd, 0)                        AS qtd_itens,
        fp.formas                                  AS formas_pagamento,
        m.criado_em,
        m.atualizado_em
      FROM movimentacoes m
      LEFT JOIN vendedoras vd ON vd.id = m.vendedora_id
      -- A peca de MAIOR VALOR representa o documento, como na consulta antiga.
      LEFT JOIN LATERAL (
        SELECT COALESCE(p.descricao_etiqueta, p.codigo_erp, LEFT(i.produto_id::text, 8))
                 AS rotulo
          FROM movimentacoes_itens i
          LEFT JOIN produtos p ON p.id = i.produto_id
         WHERE i.movimentacao_id = m.id AND i.ativo
         ORDER BY i.quantidade * i.valor_unitario DESC
         LIMIT 1
      ) prin ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS qtd
          FROM movimentacoes_itens i
         WHERE i.movimentacao_id = m.id AND i.ativo
      ) qi ON TRUE
      LEFT JOIN LATERAL (
        SELECT array_agg(DISTINCT f.nome ORDER BY f.nome) AS formas
          FROM movimentacoes_pagamentos mp
          JOIN formas_pagamento f
            ON f.id = ${formaPagamentoDe('mp')}
         WHERE mp.movimentacao_id = m.id AND mp.ativo
      ) fp ON TRUE
      WHERE TRUE ${where} ${joinPagamento}
      ORDER BY m.data_movimentacao DESC
      LIMIT $${iLimit} OFFSET $${iOffset}
      `,
      params,
    );

    return linhas.map((l) => ({
      id: l.id,
      codigoErp: l.codigo_erp,
      clienteId: l.cliente_id,
      vendedoraId: l.vendedora_id,
      vendedoraNome: l.vendedora_nome,
      dataVenda: l.data_venda,
      // A movimentacao nao tem data de contato nem desconto. Vao nulos e
      // zerados de proposito — inventar um valor seria pior que a lacuna.
      dataContato: null,
      valorBruto: Number(l.valor_bruto),
      valorDesconto: 0,
      valorTotal: Number(l.valor_total),
      status: l.status,
      ativo: l.ativo,
      produtoPrincipal: l.produto_principal,
      qtdItens: Number(l.qtd_itens),
      // O tipo diz `FormaPagamento[]` (o enum de oito), mas o que sai sao os
      // nomes da tabela. O front ja tem o fallback para texto desconhecido.
      formasPagamento: (l.formas_pagamento ??
        []) as VendaResumo['formasPagamento'],
      criadoEm: l.criado_em,
      atualizadoEm: l.atualizado_em,
    }));
  }

  async resumoAgregado(filtros: FiltroVenda): Promise<ResumoVendas> {
    const params: unknown[] = [];
    const { where, joinPagamento } = this.filtro(filtros, params);

    // RECEITA SO DAS CONCLUIDAS, como na consulta antiga — mas agora a
    // devolucao existe e e contada a parte, em vez de somar como se fosse
    // venda ou sumir sem deixar rastro.
    // UMA CTE COM O RECORTE, e os quatro numeros saindo dela. A alternativa
    // era repetir o filtro dentro da subconsulta de itens, com o alias
    // trocado — e um filtro escrito duas vezes e um filtro que diverge.
    const [linha] = await this.ds.query<LinhaResumo[]>(
      `
      WITH filtrados AS (
        SELECT m.id, m.valor, m.saida, m.entrada, m.ativo  -- bandeira-crua-ok: projecao da CTE; quem filtra e o SELECT de fora
          FROM movimentacoes m
         WHERE TRUE ${where} ${joinPagamento}
      )
      SELECT
        count(*) FILTER (WHERE ${ehVenda('f')})                    AS concluidas,
        -- O TOTAL VENDIDO, E NAO O LIQUIDO — 19/11/2026. A devolucao de um
        -- mes e quase sempre de venda de outro: as tres de novembro vieram
        -- de abril/26, setembro/26 e maio/25. Ver 'totalVendido'.
        ${totalVendido('f')}
                                                                       AS receita,
        count(*) FILTER (WHERE ${ehDevolucao('f')})                  AS devolvidas,
        count(*) FILTER (WHERE NOT f.ativo)                            AS canceladas,
        -- A CONSIGNACAO TEM ONDE SER CONTADA — 19/11/2026. Antes vinha
        -- somada as devolvidas: em novembro, 149 de 152.
        count(*) FILTER (WHERE ${ehConsignacao('f')})                AS consignacoes,
        COALESCE((
          SELECT sum(i.quantidade)
            FROM movimentacoes_itens i
            JOIN filtrados fi ON fi.id = i.movimentacao_id
           WHERE i.ativo AND ${ehVenda('fi')}
        ), 0)                                                          AS total_itens
      FROM filtrados f
      `,
      params,
    );

    const totalVendas = Number(linha?.concluidas ?? 0);
    const receitaTotal = Number(linha?.receita ?? 0);

    return {
      totalVendas,
      receitaTotal,
      ticketMedio: totalVendas > 0 ? receitaTotal / totalVendas : 0,
      totalItens: Number(linha?.total_itens ?? 0),
      porStatus: {
        concluida: totalVendas,
        devolvida: Number(linha?.devolvidas ?? 0),
        cancelada: Number(linha?.canceladas ?? 0),
        consignacao: Number(linha?.consignacoes ?? 0),
        // Nao existe venda pendente numa movimentacao; fica zero e a tela
        // deixa de mostrar um estado que nunca acontece.
        pendente: 0,
      },
    };
  }

  async comparativoPorVendedora(
    filtros: FiltroVenda,
  ): Promise<ComparativoVendedora[]> {
    const params: unknown[] = [];
    const { where, joinPagamento } = this.filtro(filtros, params);

    const linhas = await this.ds.query<LinhaComparativo[]>(
      `
      SELECT
        m.vendedora_id,
        vd.nome                                        AS vendedora_nome,
        count(*) FILTER (WHERE ${ehVenda('m')})                AS total_vendas,
        -- O TOTAL VENDIDO, E NAO O LIQUIDO — 19/11/2026. A devolucao de um
        -- mes e quase sempre de venda de outro: as tres de novembro vieram
        -- de abril/26, setembro/26 e maio/25. Ver 'totalVendido'.
        ${totalVendido('m')}
                                                       AS receita,
        COALESCE(sum(qi.qtd) FILTER (WHERE ${ehVenda('m')}), 0) AS qtd_pecas,
        count(DISTINCT m.cliente_id) FILTER (WHERE ${ehVenda('m')})
                                                       AS clientes_atendidos
      FROM movimentacoes m
      LEFT JOIN vendedoras vd ON vd.id = m.vendedora_id
      LEFT JOIN LATERAL (
        SELECT COALESCE(sum(i.quantidade), 0) AS qtd
          FROM movimentacoes_itens i
         WHERE i.movimentacao_id = m.id AND i.ativo
      ) qi ON TRUE
      WHERE m.ativo ${where} ${joinPagamento}
      GROUP BY m.vendedora_id, vd.nome
     HAVING count(*) FILTER (WHERE ${ehVenda('m')}) > 0
      ORDER BY receita DESC
      `,
      params,
    );

    return linhas.map((l) => {
      const total = Number(l.total_vendas);
      const receita = Number(l.receita);
      return {
        vendedoraId: l.vendedora_id,
        vendedoraNome: l.vendedora_nome,
        totalVendas: total,
        receita,
        ticketMedio: total > 0 ? receita / total : 0,
        // Sem desconto na movimentacao. Ver o comentario da listagem.
        descontoTotal: 0,
        qtdPecas: Number(l.qtd_pecas),
        clientesAtendidos: Number(l.clientes_atendidos),
      };
    });
  }

  async serieMensal(
    filtros: FiltroVenda,
    janela: { de: Date; ate: Date },
  ): Promise<SerieMensalVendas> {
    const params: unknown[] = [];
    const { where, joinPagamento } = this.filtro(filtros, params);

    params.push(FUSO_DA_LOJA);
    const iFuso = params.length;
    params.push(janela.de);
    const iDe = params.length;
    params.push(janela.ate);
    const iAte = params.length;

    // O ESQUELETO VEM DA JANELA, como no `/analytics/receita-mensal`: mes sem
    // venda tem que aparecer zerado, senao a curva mente sobre a queda.
    //
    // O MES E O DA LOJA: truncar sem fuso usa o do servidor, em UTC, e a venda
    // das 22h do dia 31 cai no mes seguinte.
    const linhas = await this.ds.query<{ mes: string; receita: string; total: string }[]>(
      `
      WITH serie AS (
        SELECT generate_series(
                 date_trunc('month', $${iDe}::timestamptz AT TIME ZONE $${iFuso}),
                 date_trunc('month', $${iAte}::timestamptz AT TIME ZONE $${iFuso}),
                 interval '1 month'
               ) AS mes
      ),
      vendas AS (
        SELECT date_trunc('month', m.data_movimentacao AT TIME ZONE $${iFuso}) AS mes,
               -- Ver 'totalVendido' — o mesmo de 19/11.
               ${totalVendido('m')} AS receita,
               count(*) FILTER (WHERE ${ehVenda('m')})                        AS total
          FROM movimentacoes m
         WHERE m.ativo
           AND m.data_movimentacao >= $${iDe}
           AND m.data_movimentacao <= $${iAte}
           ${where} ${joinPagamento}
         GROUP BY 1
      )
      SELECT to_char(s.mes, 'YYYY-MM')     AS mes,
             COALESCE(v.receita, 0)        AS receita,
             COALESCE(v.total, 0)          AS total
        FROM serie s
        LEFT JOIN vendas v ON v.mes = s.mes
       ORDER BY s.mes
      `,
      params,
    );

    // A meta vigente da loja — a MESMA consulta do repositorio antigo e do
    // `/analytics/receita-mensal`. Ela nao vem da movimentacao e nao muda.
    const [meta] = await this.ds.query<{ meta: number }[]>(
      `
      SELECT COALESCE(valor_alvo, 0)::float AS meta
        FROM metas
       WHERE tipo = 'GLOBAL' AND prazo >= now()
       ORDER BY criado_em DESC
       LIMIT 1
      `,
    );

    return {
      meses: linhas.map((l) => ({
        mes: l.mes,
        receita: Number(l.receita),
        totalVendas: Number(l.total),
      })),
      meta: meta?.meta ?? 0,
    };
  }

  /**
   * O DETALHE DE UM DOCUMENTO — 22/12/2026. Ver a porta para o porque.
   *
   * TRES CONSULTAS, E NAO UMA COM JSON: o cabecalho decide se as outras duas
   * chegam a rodar. Quem esta fora do recorte, ou pediu um id que nao existe,
   * para na primeira — e e o caminho que mais vai rodar numa tela onde
   * qualquer pessoa pode digitar um uuid na URL.
   *
   * O SELECT DE `produtos` E NOMINAL, e isso nao e estilo. `valor_custo`,
   * `valor_compra` e `margem_percentual` moram na mesma linha de onde sai a
   * descricao da peca: um `p.*` aqui entregaria os tres. O custo ja saiu por
   * porta lateral em 28/09 e em 01/10. O spec deste arquivo tem a assercao
   * que quebra se alguem reescrever isto com `p.*`.
   *
   * A SOMA DAS PECAS SAI DO POSTGRES. Somar em JS daria diferenca de centavo
   * num documento de 462 itens com preco de seis casas, e a tela usa essa
   * comparacao para avisar que a conta nao fecha — aviso falso e pior que
   * nenhum.
   */
  async detalhe(id: string, vendedoraIds?: string[]): Promise<VendaDetalhe | null> {
    const params: unknown[] = [id];
    let recorte = '';
    if (vendedoraIds) {
      params.push(vendedoraIds);
      recorte = `AND m.vendedora_id = ANY($${params.length}::uuid[])`;
    }

    const [cab] = await this.ds.query<LinhaDetalhe[]>(
      `
      SELECT
        m.id,
        m.id_erp                AS codigo_erp,
        m.numero,
        m.data_movimentacao     AS data_venda,
        ${STATUS_SQL}           AS status,
        m.ativo,
        op.nome                 AS operacao,
        emp.nome                AS empresa,
        m.cliente_id,
        cli.nome                AS cliente_nome,
        m.vendedora_id,
        vd.nome                 AS vendedora_nome,
        m.valor                 AS valor_total,
        m.desconto_valor        AS desconto_total,
        m.valor_sem_desconto,
        soma.total              AS soma_dos_itens
      FROM movimentacoes m
      LEFT JOIN operacoes  op  ON op.id  = m.operacao_id
      LEFT JOIN empresas   emp ON emp.id = m.empresa_id
      LEFT JOIN clientes   cli ON cli.id = m.cliente_id
      LEFT JOIN vendedoras vd  ON vd.id  = m.vendedora_id
      LEFT JOIN LATERAL (
        SELECT ROUND(SUM(i.quantidade * i.valor_unitario), 2) AS total
          FROM movimentacoes_itens i
         WHERE i.movimentacao_id = m.id AND i.ativo
      ) soma ON TRUE
      WHERE m.id = $1 ${recorte}
      `,
      params,
    );

    if (!cab) return null;

    const itens = await this.ds.query<LinhaDetalheItem[]>(
      `
      SELECT
        i.n_item,
        i.produto_id,
        p.codigo_erp,
        p.descricao_etiqueta                        AS descricao,
        p.categoria,
        i.quantidade,
        i.valor_unitario,
        i.desconto_valor,
        i.valor_unitario_sem_desconto,
        ROUND(i.quantidade * i.valor_unitario, 2)   AS valor_total_item
      FROM movimentacoes_itens i
      LEFT JOIN produtos p ON p.id = i.produto_id
      WHERE i.movimentacao_id = $1 AND i.ativo
      ORDER BY i.n_item
      `,
      [id],
    );

    const pagamentos = await this.ds.query<LinhaDetalhePagamento[]>(
      `
      SELECT
        mp.n_parcela,
        f.nome    AS forma,
        mp.valor
      FROM movimentacoes_pagamentos mp
      LEFT JOIN formas_pagamento f
        ON f.id = ${formaPagamentoDe('mp')}
      WHERE mp.movimentacao_id = $1 AND mp.ativo
      ORDER BY mp.n_parcela NULLS LAST
      `,
      [id],
    );

    return {
      id: cab.id,
      codigoErp: cab.codigo_erp,
      numero: cab.numero,
      dataVenda: cab.data_venda,
      status: cab.status,
      ativo: cab.ativo,
      operacao: cab.operacao,
      empresa: cab.empresa,
      clienteId: cab.cliente_id,
      clienteNome: cab.cliente_nome,
      vendedoraId: cab.vendedora_id,
      vendedoraNome: cab.vendedora_nome,
      valorTotal: Number(cab.valor_total),
      descontoTotal: Number(cab.desconto_total ?? 0),
      // NULO CONTINUA NULO. `valor_sem_desconto` e nulo em toda a base, e
      // transformar em 0 diria "nao teve desconto" onde o certo e "o ERP nao
      // mandou esse numero".
      valorSemDesconto:
        cab.valor_sem_desconto === null ? null : Number(cab.valor_sem_desconto),
      // Documento sem peca ativa: o LATERAL devolve NULL, e a soma e zero.
      somaDosItens: Number(cab.soma_dos_itens ?? 0),
      itens: itens.map((i) => ({
        nItem: i.n_item,
        produtoId: i.produto_id,
        codigoErp: i.codigo_erp,
        descricao: i.descricao,
        categoria: i.categoria,
        quantidade: Number(i.quantidade),
        valorUnitario: Number(i.valor_unitario),
        descontoValor: Number(i.desconto_valor ?? 0),
        valorUnitarioSemDesconto:
          i.valor_unitario_sem_desconto === null
            ? null
            : Number(i.valor_unitario_sem_desconto),
        valorTotalItem: Number(i.valor_total_item),
      })),
      pagamentos: pagamentos.map((p) => ({
        nParcela: p.n_parcela,
        forma: p.forma,
        valor: Number(p.valor),
      })),
    };
  }
}

/** O cabecalho do detalhe, cru: todo decimal chega como texto. */
interface LinhaDetalhe {
  id: string;
  codigo_erp: string | null;
  numero: number | null;
  data_venda: Date;
  status: StatusVenda;
  ativo: boolean;
  operacao: string | null;
  empresa: string | null;
  cliente_id: string | null;
  cliente_nome: string | null;
  vendedora_id: string | null;
  vendedora_nome: string | null;
  valor_total: string;
  desconto_total: string | null;
  valor_sem_desconto: string | null;
  /** NULL quando o documento nao tem nenhuma peca ativa. */
  soma_dos_itens: string | null;
}

interface LinhaDetalheItem {
  n_item: number;
  produto_id: string | null;
  codigo_erp: string | null;
  descricao: string | null;
  categoria: string | null;
  quantidade: string;
  valor_unitario: string;
  desconto_valor: string | null;
  valor_unitario_sem_desconto: string | null;
  valor_total_item: string;
}

interface LinhaDetalhePagamento {
  n_parcela: number | null;
  forma: string | null;
  valor: string;
}

interface LinhaListagem {
  id: string;
  codigo_erp: string | null;
  cliente_id: string | null;
  vendedora_id: string | null;
  vendedora_nome: string | null;
  data_venda: Date;
  valor_bruto: string;
  valor_total: string;
  status: StatusVenda;
  ativo: boolean;
  produto_principal: string | null;
  qtd_itens: number;
  formas_pagamento: string[] | null;
  criado_em: Date;
  atualizado_em: Date;
}

interface LinhaResumo {
  concluidas: string;
  consignacoes: string;
  receita: string;
  devolvidas: string;
  canceladas: string;
  total_itens: string;
}

interface LinhaComparativo {
  vendedora_id: string | null;
  vendedora_nome: string | null;
  total_vendas: string;
  receita: string;
  qtd_pecas: string;
  clientes_atendidos: string;
}
