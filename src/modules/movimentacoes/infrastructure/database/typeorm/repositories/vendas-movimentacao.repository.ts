import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
// A REGRA DA VENDA VEM DO SHARED, EM TODAS AS CONSULTAS DESTE ARQUIVO.
// Ate 18/11/2026 as antigas (de 25/09) filtravam `m.saida` a mao, e foi por
// isso que a consignacao passou tres anos contando como venda: o helper
// existia e a maioria das consultas nao passava por ele. Ver
// `sem-filtro-cru.spec.ts`, que agora quebra a suite se alguem voltar atras.
import {
  devolucaoEfetiva,
  ehConsignacao,
  ehDevolucao,
  ehVenda,
  receitaLiquida,
  vendaEfetiva,
} from '../../../../../../shared/database/sql/movimentacao-como-venda';
import type {
  ComparacaoAnual,
  ConsignacoesDoPeriodo,
  DevolucoesDoPeriodo,
  FiltroVendasDetalhadas,
  IVendasMovimentacaoRepository,
  ItemDaVenda,
  VendasDeUmaEmpresa,
  VendaDetalhada,
  ItemMaisVendido,
  VendedoraPorFamilia,
  VendedoraPorFamiliaNoAno,
  FaixaDeValor,
  JanelaDeVendas,
  PecasNaFaixa,
  ResumoDeVendas,
  VendedoraNoRanking,
  VendasPorCor,
  VendasPorPedraCru,
  VendasPorTipoCru,
} from '../../../../domain/ports/repositories/vendas-movimentacao-repository.port';

/**
 * A venda lida da movimentacao. Ver a porta para o porque.
 *
 * ==========================================================================
 * O QUE E VENDA E O QUE E DEVOLUCAO, AQUI DENTRO.
 *
 * Nao se olha o NOME da operacao: `saida` e `entrada` sao colunas booleanas do
 * proprio documento, gravadas pelo ERP, e sobrevivem a alguem renomear
 * "DEVOLUCAO DE VENDA" para outra coisa amanha. Na copia de 25/09 as duas
 * classificacoes batem exatamente — 1.287 saidas para 1.287 VENDA, 101
 * entradas para 101 DEVOLUCAO.
 *
 * `ativo = true` em todas as contas: documento cancelado no ERP chega como
 * reenvio com `ativo: false`, e cancelado nao e venda.
 * ==========================================================================
 */
@Injectable()
export class VendasMovimentacaoRepository
  implements IVendasMovimentacaoRepository
{
  constructor(
    @InjectDataSource()
    private readonly ds: DataSource,
  ) {}

  /**
   * AS VENDAS, UMA A UMA — 02/10/2026.
   *
   * ======================================================================
   * A AGENTE SABIA O TOTAL E NAO SABIA QUAIS ERAM.
   *
   * "Em setembro o Marco Abreu fez 2 vendas, R$ 217.520" — e, perguntada
   * quem comprou, nao tinha o que responder. Todas as consultas de venda
   * eram agregadas; faltava a linha.
   * ======================================================================
   *
   * AS PECAS VEM NA MESMA VARREDURA, por subconsulta. Medido: 1,6 peca por
   * venda na media, 13 no maximo — listar as pecas de dez vendas da umas
   * dezesseis linhas. Uma segunda pergunta ("e o que ela comprou?") seria
   * atrito a cada consulta, para economizar o que cabe.
   *
   * CANCELADA FICA DE FORA: nao e compra. A DEVOLUCAO entra, marcada — no
   * historico de um cliente, ela e informacao e nao ruido.
   */
  async listarDetalhadas(
    filtro: FiltroVendasDetalhadas,
    limite: number,
  ): Promise<{ vendas: VendaDetalhada[]; total: number }> {
    const params: unknown[] = [];
    const conds: string[] = ['m.ativo'];

    // ====================================================================
    // SO A VENDA, POR PADRAO — 27/10/2026.
    //
    // Era `['m.ativo']` sozinho, e por isso a devolucao entrava na lista E
    // na contagem: "43 vendas em 2026" eram 38 saidas e 5 entradas, contra
    // as "38 vendas" que o resumo tinha dito duas mensagens antes.
    //
    // As outras onze consultas desta classe sempre filtraram `m.saida`;
    // esta era a unica fora da regra. Ver `FiltroVendasDetalhadas.status`.
    // ====================================================================
    // CONSIGNACAO NAO E NENHUM DOS DOIS, nem mesmo em 'TODAS' — 18/11/2026.
    // 'TODAS' significa venda E devolucao, e nao "tudo que ha na tabela": as
    // 149 consignacoes de novembro apareciam aqui marcadas "Concluída".
    if (filtro.status === 'DEVOLVIDAS') conds.push(ehDevolucao('m'));
    else if (filtro.status === 'TODAS') {
      conds.push(`(${ehVenda('m')} OR ${ehDevolucao('m')})`);
    } else conds.push(ehVenda('m'));

    if (filtro.janela) {
      params.push(filtro.janela.de, filtro.janela.ate);
      conds.push(`m.data_movimentacao BETWEEN $${params.length - 1} AND $${params.length}`);
    }
    if (filtro.clienteId) {
      params.push(filtro.clienteId);
      conds.push(`m.cliente_id = $${params.length}`);
    }
    if (filtro.vendedoraId) {
      params.push(filtro.vendedoraId);
      conds.push(`m.vendedora_id = $${params.length}`);
    }
    // A EMPRESA DO GRUPO — 26/10/2026. A coluna ja existia e nenhuma
    // consulta de venda a olhava: todo numero era a soma dos oito CNPJs.
    if (filtro.empresaId) {
      params.push(filtro.empresaId);
      conds.push(`m.empresa_id = $${params.length}`);
    }
    if (filtro.documento) {
      // O numero vem como a pessoa fala dele ("1157", "a 1.157"). So digito.
      params.push(filtro.documento.replace(/\D/g, ''));
      conds.push(`m.numero = $${params.length}`);
    }
    params.push(limite);

    const linhas = await this.ds.query<
      {
        documento: string | null;
        data: Date;
        cliente_codigo: string | null;
        cliente: string | null;
        vendedora: string | null;
        valor: string;
        status: string;
        itens: ItemDaVenda[] | null;
        total: string;
      }[]
    >(
      `
      SELECT m.numero                        AS documento,
             m.data_movimentacao             AS data,
             c.codigo_erp                    AS cliente_codigo,
             c.nome                          AS cliente,
             v.nome                          AS vendedora,
             m.valor                         AS valor,
             -- A CONSIGNACAO TAMBEM TEM A BANDEIRA DE ENTRADA, e sem o
             -- primeiro ramo ela sairia rotulada "Devolvida" — foi o que a
             -- gestao viu em 17/11. Hoje o WHERE ja a exclui; o ramo fica
             -- porque um filtro futuro pode traze-la, e rotular errado e
             -- pior do que nao mostrar.
             CASE WHEN ${ehConsignacao('m')} THEN 'consignacao'
                  WHEN ${ehDevolucao('m')}   THEN 'devolvida'
                  ELSE                            'concluida' END AS status,
             -- NUMERO AQUI, TEXTO LA. Ver o comentario em ItemDaVenda.
             (SELECT jsonb_agg(
                       jsonb_build_object(
                         'quantidade', i.quantidade::float,
                         'nome', COALESCE(NULLIF(p.descricao_etiqueta, ''), p.codigo_erp, 'peça sem descrição'),
                         'valor', (i.quantidade * i.valor_unitario)::float)
                       ORDER BY i.quantidade * i.valor_unitario DESC)
                FROM movimentacoes_itens i
                LEFT JOIN produtos p ON p.id = i.produto_id
               WHERE i.movimentacao_id = m.id AND i.ativo) AS itens,
             count(*) OVER ()                AS total
      FROM movimentacoes m
      LEFT JOIN clientes   c ON c.id = m.cliente_id
      LEFT JOIN vendedoras v ON v.id = m.vendedora_id
      WHERE ${conds.join(' AND ')}
      ORDER BY m.data_movimentacao DESC
      LIMIT $${params.length}
      `,
      params,
    );

    return {
      vendas: linhas.map((l) => ({
        documento: l.documento,
        data: l.data,
        clienteCodigo: l.cliente_codigo,
        cliente: l.cliente,
        vendedora: l.vendedora,
        valor: Number(l.valor),
        status: l.status,
        itens: l.itens ?? [],
      })),
      total: Number(linhas[0]?.total ?? 0),
    };
  }


  /**
   * A QUEBRA POR EMPRESA — 02/10/2026.
   *
   * ======================================================================
   * A COLUNA EXISTIA E NINGUEM OLHAVA.
   *
   * Perguntada pelo faturamento da MP Comercio, a agente procurou "MP" na
   * lista de CLIENTES — porque empresa nao existia para ferramenta nenhuma.
   * Todo numero que a gestao ve e, ate aqui, a soma dos CNPJs do grupo.
   * ======================================================================
   *
   * A CONTAGEM e so das vendas; a RECEITA abate a devolucao, como em todo o
   * resto. Empresa que so teve devolucao no recorte aparece com receita
   * negativa — e foi o que aconteceu de verdade naquele periodo.
   */
  async receitaPorEmpresa(janela?: JanelaDeVendas): Promise<VendasDeUmaEmpresa[]> {
    const params: unknown[] = [];
    let periodo = '';
    if (janela) {
      params.push(janela.de, janela.ate);
      periodo = `AND m.data_movimentacao BETWEEN $${params.length - 1} AND $${params.length}`;
    }

    const linhas = await this.ds.query<
      { empresa: string; vendas: string; receita: string; devolucoes: string }[]
    >(
      `
      SELECT e.nome                                          AS empresa,
             count(*) FILTER (WHERE ${vendaEfetiva('m')})     AS vendas,
             ${receitaLiquida('m')}                          AS receita,
             count(*) FILTER (WHERE ${devolucaoEfetiva('m')}) AS devolucoes
      FROM movimentacoes m
      JOIN empresas e ON e.id = m.empresa_id
      WHERE m.ativo ${periodo}
      GROUP BY e.nome
      ORDER BY receita DESC
      `,
      params,
    );

    return linhas.map((l) => ({
      empresa: l.empresa,
      vendas: Number(l.vendas),
      receita: Number(l.receita),
      devolucoes: Number(l.devolucoes),
    }));
  }

  async resumo(
    janela: JanelaDeVendas,
    vendedoraId?: string | null,
    vendedoras: string[] | null = null,
  ): Promise<ResumoDeVendas> {
    // UMA VARREDURA SO para os quatro numeros. Duas consultas separadas
    // dariam o mesmo resultado e leriam a tabela duas vezes — e esta e a
    // consulta que toda pergunta sobre venda vai passar.
    const [linha] = await this.ds.query<
      {
        quantidade: string;
        valor_vendas: string;
        devolucoes: string;
        valor_devolvido: string;
        clientes: string;
      }[]
    >(
      `
      SELECT
        count(*) FILTER (WHERE ${ehVenda('m')})                       AS quantidade,
        COALESCE(sum(m.valor) FILTER (WHERE ${ehVenda('m')}), 0)      AS valor_vendas,
        count(*) FILTER (WHERE ${ehDevolucao('m')})                     AS devolucoes,
        COALESCE(sum(m.valor) FILTER (WHERE ${ehDevolucao('m')}), 0)    AS valor_devolvido,
        -- CLIENTES DISTINTOS, na mesma varredura: quem comprou tres vezes
        -- conta 1 aqui e 3 na quantidade, e as duas perguntas existem.
        count(DISTINCT m.cliente_id) FILTER (WHERE ${ehVenda('m')})   AS clientes
        FROM movimentacoes m
       WHERE m.ativo
         AND m.data_movimentacao >= $1
         AND m.data_movimentacao <= $2
         AND ($3::uuid IS NULL OR m.vendedora_id = $3::uuid)
         -- O RECORTE DE EQUIPE (17/11/2026): NULL e a loja inteira, lista
         -- vazia nao devolve nada. Conversa com o $3, que e UMA vendedora.
         AND ($4::uuid[] IS NULL OR m.vendedora_id = ANY($4::uuid[]))
      `,
      [janela.de, janela.ate, vendedoraId ?? null, vendedoras],
    );

    const quantidade = Number(linha?.quantidade ?? 0);
    const vendas = Number(linha?.valor_vendas ?? 0);
    const valorDevolvido = Number(linha?.valor_devolvido ?? 0);
    const receita = vendas - valorDevolvido;

    return {
      quantidade,
      receita,
      // O ticket usa a receita LIQUIDA: um mes com devolucao grande tem ticket
      // menor, e e essa a leitura util.
      ticketMedio: quantidade > 0 ? receita / quantidade : 0,
      devolucoes: Number(linha?.devolucoes ?? 0),
      valorDevolvido,
      clientes: Number(linha?.clientes ?? 0),
    };
  }

  /**
   * AS DUAS PONTAS DA CONSIGNACAO — 18/11/2026. Ver a porta.
   *
   * ======================================================================
   * AQUI O NOME DA OPERACAO MANDA, E E A UNICA CONSULTA EM QUE ISSO VALE.
   *
   * Em todo o resto a regra e a BANDEIRA, porque "saiu e entrou ao mesmo
   * tempo" descreve o que a coisa e. Mas a bandeira nao sabe distinguir IDA
   * de VOLTA — as duas pontas sao identicas nela. Quem sabe e a operacao.
   *
   * O casamento foi conferido na copia de producao em 18/11, e e perfeito
   * nos 6.382 documentos:
   *
   *   CONSIGNACAO ............. ESTOQUES -> CONTAS DE ...
   *   RETORNO DE CONSIGNACAO .. CONTAS DE ... -> ESTOQUES
   *
   * O casamento com o grupo de estoque e o que torna seguro depender do
   * nome: se um dia a operacao for renomeada e o prefixo RETORNO sumir, a
   * ida e a volta trocam de lugar e os dois numeros ficam espelhados — um
   * erro visivel, e nao silencioso.
   * ======================================================================
   */
  async consignacoes(
    janela: JanelaDeVendas,
    vendedoras: string[] | null = null,
  ): Promise<ConsignacoesDoPeriodo> {
    const [linha] = await this.ds.query<
      {
        saidas: string;
        valor_saidas: string;
        pecas_saidas: string;
        retornos: string;
        valor_retornos: string;
        pecas_retornos: string;
      }[]
    >(
      `
      WITH consig AS (
        SELECT m.id,
               m.valor,
               upper(COALESCE(o.nome, '')) LIKE 'RETORNO%' AS volta,
               COALESCE((
                 SELECT sum(i.quantidade)
                   FROM movimentacoes_itens i
                  WHERE i.movimentacao_id = m.id AND i.ativo
               ), 0) AS pecas
          FROM movimentacoes m
          LEFT JOIN operacoes o ON o.id = m.operacao_id
         WHERE ${ehConsignacao('m')}
           AND m.data_movimentacao BETWEEN $1 AND $2
           AND ($3::uuid[] IS NULL OR m.vendedora_id = ANY($3::uuid[]))
      )
      SELECT count(*) FILTER (WHERE NOT c.volta)                     AS saidas,
             COALESCE(sum(c.valor) FILTER (WHERE NOT c.volta), 0)    AS valor_saidas,
             COALESCE(sum(c.pecas) FILTER (WHERE NOT c.volta), 0)    AS pecas_saidas,
             count(*) FILTER (WHERE c.volta)                         AS retornos,
             COALESCE(sum(c.valor) FILTER (WHERE c.volta), 0)        AS valor_retornos,
             COALESCE(sum(c.pecas) FILTER (WHERE c.volta), 0)        AS pecas_retornos
      FROM consig c
      `,
      [janela.de, janela.ate, vendedoras],
    );

    // O QUE AINDA ESTA FORA e uma POSICAO: nao leva a janela, so o recorte
    // de vendedoras. Ver o comentario na porta.
    const [aberto] = await this.ds.query<
      { pecas: string; valor: string; do_periodo: string }[]
    >(
      `
      WITH por_peca AS (
        SELECT i.produto_id,
               sum(i.quantidade) FILTER (WHERE ${ehConsignacao('m')}
                 AND upper(COALESCE(o.nome, '')) NOT LIKE 'RETORNO%')  AS saiu,
               sum(i.quantidade) FILTER (WHERE ${ehConsignacao('m')}
                 AND upper(COALESCE(o.nome, '')) LIKE 'RETORNO%')      AS voltou,
               sum(i.quantidade) FILTER (WHERE ${ehVenda('m')})          AS vendida,
               -- O PRECO DA ULTIMA IDA, UNITARIO — 23/11/2026. Era
               -- max(quantidade * valor_unitario) sobre TODO movimento de
               -- consignacao do produto, ida ou volta: o maior total de linha
               -- que ele ja teve, sem relacao com quantas pecas estao fora
               -- agora. O ANEL FANCY saiu num lote de 2 e voltou 1 — contava
               -- os dois (R$ 99.000) por uma peca na rua (R$ 39.900).
               (array_agg(i.valor_unitario ORDER BY m.data_movimentacao DESC)
                 FILTER (WHERE ${ehConsignacao('m')}
                   AND upper(COALESCE(o.nome, '')) NOT LIKE 'RETORNO%'))[1] AS unitario,
               max(m.data_movimentacao) FILTER (WHERE ${ehConsignacao('m')}
                 AND upper(COALESCE(o.nome, '')) NOT LIKE 'RETORNO%')    AS ultima_saida
          FROM movimentacoes m
          JOIN movimentacoes_itens i ON i.movimentacao_id = m.id AND i.ativo
          LEFT JOIN operacoes o ON o.id = m.operacao_id
         WHERE m.ativo AND i.produto_id IS NOT NULL
           AND ($1::uuid[] IS NULL OR m.vendedora_id = ANY($1::uuid[]))
         GROUP BY i.produto_id
      ), abertas AS (
        -- O SALDO NOMEADO UMA VEZ. As tres colunas de baixo usam a mesma
        -- subtracao; repeti-la em cada uma e o jeito de elas sairem de
        -- sincronia na primeira mudanca.
        SELECT (COALESCE(saiu, 0) - COALESCE(voltou, 0) - COALESCE(vendida, 0)) AS saldo,
               unitario,
               ultima_saida
          FROM por_peca
         WHERE COALESCE(saiu, 0) > COALESCE(voltou, 0) + COALESCE(vendida, 0)
      )
      -- PECA, E NAO PRODUTO — 23/11/2026. Era count(*) sobre uma CTE agrupada
      -- por produto_id: a agente dizia "146 pecas" onde sao 147, porque o
      -- PIERCING 40PTS saiu 17, voltou 15, e tem DUAS fora. E o unico produto
      -- da base com mais de uma peca em aberto, e por isso o erro passou
      -- despercebido. A tela de Consignacoes ja nasceu certa em 19/11.
      SELECT COALESCE(sum(saldo), 0)            AS pecas,
             COALESCE(sum(saldo * unitario), 0) AS valor,
             -- A PONTE: destas, quantas sairam dentro da janela. Ver a porta.
             -- NA MESMA UNIDADE das pecas: a agente diz "N neste periodo e M
             -- de meses anteriores", e o M sai de pecas - do_periodo. Contar
             -- produto aqui e peca ali faria a subtracao misturar unidades.
             COALESCE(sum(saldo) FILTER (
               WHERE ultima_saida BETWEEN $2 AND $3), 0) AS do_periodo
        FROM abertas
      `,
      [vendedoras, janela.de, janela.ate],
    );

    return {
      saidas: {
        quantidade: Number(linha?.saidas ?? 0),
        valor: Number(linha?.valor_saidas ?? 0),
        pecas: Number(linha?.pecas_saidas ?? 0),
      },
      retornos: {
        quantidade: Number(linha?.retornos ?? 0),
        valor: Number(linha?.valor_retornos ?? 0),
        pecas: Number(linha?.pecas_retornos ?? 0),
      },
      emAberto: {
        pecas: Number(aberto?.pecas ?? 0),
        valor: Number(aberto?.valor ?? 0),
        doPeriodo: Number(aberto?.do_periodo ?? 0),
      },
    };
  }

  /**
   * AS DEVOLUCOES DE VENDA, EM NUMERO — 18/11/2026. Ver a porta.
   *
   * DOCUMENTO E PECA SAO DUAS CONTAS, e e por isso que as pecas vem de
   * subconsulta e nao de JOIN: juntar os itens multiplicaria `m.valor` por
   * item e o valor sairia inflado.
   *
   * NAO CONFUNDIR COM RETORNO DE CONSIGNACAO: aqui e ENTRADA SEM SAIDA, de
   * peca que foi vendida e voltou. O retorno tem as duas bandeiras.
   */
  async devolucoes(
    janela: JanelaDeVendas,
    vendedoras: string[] | null = null,
  ): Promise<DevolucoesDoPeriodo> {
    const [linha] = await this.ds.query<
      { documentos: string; pecas: string; valor: string }[]
    >(
      `
      SELECT count(*)                       AS documentos,
             COALESCE(sum(m.valor), 0)      AS valor,
             COALESCE(sum((
               SELECT sum(i.quantidade)
                 FROM movimentacoes_itens i
                WHERE i.movimentacao_id = m.id AND i.ativo
             )), 0)                         AS pecas
        FROM movimentacoes m
       WHERE ${ehDevolucao('m')}
         AND m.data_movimentacao BETWEEN $1 AND $2
         AND ($3::uuid[] IS NULL OR m.vendedora_id = ANY($3::uuid[]))
      `,
      [janela.de, janela.ate, vendedoras],
    );

    return {
      documentos: Number(linha?.documentos ?? 0),
      pecas: Number(linha?.pecas ?? 0),
      valor: Number(linha?.valor ?? 0),
    };
  }

  async rankingDeVendedoras(
    janela: JanelaDeVendas,
    limite: number,
  ): Promise<VendedoraNoRanking[]> {
    // A DEVOLUCAO ABATE NA VENDEDORA CERTA: o documento de devolucao carrega a
    // vendedora da venda original, entao o LEFT JOIN cobre o caso de ela ter
    // so devolucao no periodo — e aparecer com valor negativo, que e verdade.
    const linhas = await this.ds.query<
      {
        vendedora_id: string;
        nome: string | null;
        codigo_erp: string | null;
        quantidade: string;
        valor: string;
        pecas: string;
        devolvidas: string;
        valor_devolvido: string;
        familias: { familia: string; quantidade: number }[] | null;
        familias_devolvidas: { familia: string; quantidade: number }[] | null;
      }[]
    >(
      `
      SELECT v.id                                                AS vendedora_id,
             v.nome                                              AS nome,
             v.codigo_erp                                        AS codigo_erp,
             count(*) FILTER (WHERE ${ehVenda('m')})                     AS quantidade,
             -- O VALOR SEGUE AS PECAS, E NAO ABATE — 18/11/2026.
             --
             -- Ele descontava a devolucao enquanto as pecas logo abaixo nao
             -- descontavam desde 02/10, pelo motivo escrito ali. A conta era a
             -- mesma e a resposta era outra: em 18/11, na MESMA conversa, a
             -- Bianca saiu com R$ 381.150,80 em "quanto ela vendeu" e
             -- R$ 368.624,80 em "quem mais vendeu".
             --
             -- O devolvido continua vindo ao lado, nas duas colunas abaixo, e
             -- e assim que a agente diz "1 devolvida (R$ 12.526,00)" sem
             -- esconder nada nem embutir no total.
             COALESCE(sum(m.valor) FILTER (WHERE ${ehVenda('m')}), 0)     AS valor,
             -- AS PECAS SAO AS VENDIDAS, e o que voltou vem ao lado em vez de
             -- abater (02/10/2026). Abatendo, a Ylka era "2 vendas, 0 pecas":
             -- ela vendeu duas, e as duas que voltaram eram de outro mes.
             COALESCE(sum(qi.qtd) FILTER (WHERE ${ehVenda('m')}), 0)       AS pecas,
             COALESCE(sum(qi.qtd) FILTER (WHERE ${ehDevolucao('m')}), 0)     AS devolvidas,
             COALESCE(sum(m.valor) FILTER (WHERE ${ehDevolucao('m')}), 0)    AS valor_devolvido,
             -- A QUEBRA POR TIPO, numa subconsulta por vendedora (02/10/2026).
             -- Agrupar por familia no mesmo GROUP BY daria uma linha por tipo,
             -- e a vendedora apareceria varias vezes no ranking.
             --
             -- SO SAIDA AQUI, desde 02/10. Enquanto a quebra era liquida uma
             -- familia podia fechar NEGATIVA, e o teto de tipos do formatador
             -- escondia justamente ela: a Bianca saiu com "5 pecas" e quatro
             -- tipos somando 6. Separando venda de devolucao, familia negativa
             -- deixa de existir e a soma fecha por construcao.
             (SELECT jsonb_agg(
                       jsonb_build_object('familia', f.familia, 'quantidade', f.qtd)
                       ORDER BY f.qtd DESC)
                FROM (
                  SELECT COALESCE(NULLIF(p.familia, ''), 'sem tipo') AS familia,
                         sum(i.quantidade) AS qtd
                    FROM movimentacoes mm
                    JOIN movimentacoes_itens i ON i.movimentacao_id = mm.id AND i.ativo
                    LEFT JOIN produtos p ON p.id = i.produto_id
                   WHERE mm.vendedora_id = v.id
                     AND mm.ativo
                     AND ${ehVenda('mm')}
                     AND mm.data_movimentacao >= $1
                     AND mm.data_movimentacao <= $2
                   GROUP BY 1
                ) f)                                               AS familias,
             -- A IRMA, do outro lado: o que VOLTOU, por tipo. Duas consultas
             -- em vez de uma assinada porque sao dois numeros na linha, e
             -- somar os dois num so foi justamente o que deu errado.
             (SELECT jsonb_agg(
                       jsonb_build_object('familia', f.familia, 'quantidade', f.qtd)
                       ORDER BY f.qtd DESC)
                FROM (
                  SELECT COALESCE(NULLIF(p.familia, ''), 'sem tipo') AS familia,
                         sum(i.quantidade) AS qtd
                    FROM movimentacoes mm
                    JOIN movimentacoes_itens i ON i.movimentacao_id = mm.id AND i.ativo
                    LEFT JOIN produtos p ON p.id = i.produto_id
                   WHERE mm.vendedora_id = v.id
                     AND mm.ativo
                     AND ${ehDevolucao('mm')}
                     AND mm.data_movimentacao >= $1
                     AND mm.data_movimentacao <= $2
                   GROUP BY 1
                ) f)                                               AS familias_devolvidas
        FROM movimentacoes m
        JOIN vendedoras v ON v.id = m.vendedora_id
        -- As pecas somadas POR FORA do agrupamento: contar item no mesmo
        -- GROUP BY multiplicaria a venda por linha de item.
        LEFT JOIN LATERAL (
          SELECT COALESCE(sum(i.quantidade), 0) AS qtd
            FROM movimentacoes_itens i
           WHERE i.movimentacao_id = m.id AND i.ativo
        ) qi ON TRUE
       WHERE m.ativo
         AND m.data_movimentacao >= $1
         AND m.data_movimentacao <= $2
       GROUP BY v.id, v.nome, v.codigo_erp
      HAVING count(*) FILTER (WHERE ${ehVenda('m')}) > 0
       ORDER BY valor DESC
       LIMIT $3
      `,
      [janela.de, janela.ate, limite],
    );

    return linhas.map((l) => ({
      vendedoraId: l.vendedora_id,
      nome: l.nome ?? '',
      codigoErp: l.codigo_erp,
      quantidade: Number(l.quantidade),
      valor: Number(l.valor),
      pecas: Number(l.pecas),
      devolvidas: Number(l.devolvidas),
      valorDevolvido: Number(l.valor_devolvido),
      familias: (l.familias ?? []).map((f) => ({
        familia: f.familia,
        quantidade: Number(f.quantidade),
      })),
      familiasDevolvidas: (l.familias_devolvidas ?? []).map((f) => ({
        familia: f.familia,
        quantidade: Number(f.quantidade),
      })),
    }));
  }

  async pecasPorFaixaDeValor(
    janela: JanelaDeVendas,
    faixa: FaixaDeValor,
    limite: number,
    deslocamento: number,
    vendedoraId?: string | null,
  ): Promise<PecasNaFaixa> {
    // TRES CONSULTAS PEQUENAS, e nao uma esperta: o total, a quebra por
    // vendedora e as linhas respondem a perguntas diferentes e tem recortes
    // diferentes (so as linhas tem teto). Espremer as tres numa so
    // economizaria uma ida ao banco e custaria a leitura.
    const p = [
      janela.de,
      janela.ate,
      faixa.minimo ?? null,
      faixa.maximo ?? null,
      vendedoraId ?? null,
    ];

    // A FAIXA E DO `valor_unitario` — ver o porque no port.
    const ONDE = `
       WHERE m.ativo
         AND i.ativo
         AND m.data_movimentacao >= $1
         AND m.data_movimentacao <= $2
         AND ($3::numeric IS NULL OR i.valor_unitario >= $3::numeric)
         AND ($4::numeric IS NULL OR i.valor_unitario <= $4::numeric)
         AND ($5::uuid IS NULL OR m.vendedora_id = $5::uuid)`;

    const [totais] = await this.ds.query<{ pecas: string; valor: string }[]>(
      `SELECT COALESCE(sum(i.quantidade), 0)                    AS pecas,
              COALESCE(sum(i.quantidade * i.valor_unitario), 0) AS valor
         FROM movimentacoes_itens i
         JOIN movimentacoes m ON m.id = i.movimentacao_id
         ${ONDE} AND ${ehVenda('m')}`,
      p,
    );

    // AS DEVOLVIDAS, da mesma faixa e do mesmo periodo. NAO entram na
    // contagem; entram na resposta.
    const [devolvidas] = await this.ds.query<{ pecas: string }[]>(
      `SELECT COALESCE(sum(i.quantidade), 0) AS pecas
         FROM movimentacoes_itens i
         JOIN movimentacoes m ON m.id = i.movimentacao_id
         ${ONDE} AND ${ehDevolucao('m')}`,
      p,
    );

    const porVendedora = await this.ds.query<
      { nome: string | null; pecas: string; valor: string }[]
    >(
      `SELECT v.nome                                            AS nome,
              COALESCE(sum(i.quantidade), 0)                    AS pecas,
              COALESCE(sum(i.quantidade * i.valor_unitario), 0) AS valor
         FROM movimentacoes_itens i
         JOIN movimentacoes m ON m.id = i.movimentacao_id
         LEFT JOIN vendedoras v ON v.id = m.vendedora_id
         ${ONDE} AND ${ehVenda('m')}
        GROUP BY v.nome
        ORDER BY pecas DESC, valor DESC`,
      p,
    );

    const linhas = await this.ds.query<
      {
        codigo_erp: string | null;
        descricao: string | null;
        valor_unitario: string;
        quantidade: string;
        quando: Date;
        cliente_nome: string | null;
        vendedora_nome: string | null;
        total: string;
      }[]
    >(
      `SELECT pr.codigo_erp         AS codigo_erp,
              pr.descricao_etiqueta AS descricao,
              i.valor_unitario      AS valor_unitario,
              i.quantidade          AS quantidade,
              m.data_movimentacao   AS quando,
              c.nome                AS cliente_nome,
              v.nome                AS vendedora_nome,
              COUNT(*) OVER ()      AS total
         FROM movimentacoes_itens i
         JOIN movimentacoes m ON m.id = i.movimentacao_id
         LEFT JOIN produtos pr  ON pr.id = i.produto_id
         LEFT JOIN clientes c   ON c.id = m.cliente_id
         LEFT JOIN vendedoras v ON v.id = m.vendedora_id
         ${ONDE} AND ${ehVenda('m')}
        -- O DESEMPATE POR DATA E CODIGO existe para paginar: so por valor,
        -- duas pecas do mesmo preco trocam de lugar entre as paginas e uma
        -- delas some. Mesma licao de 05/10.
        ORDER BY i.valor_unitario DESC, m.data_movimentacao DESC, pr.codigo_erp
        LIMIT $6 OFFSET $7`,
      [...p, limite, deslocamento],
    );

    return {
      pecas: Number(totais?.pecas ?? 0),
      valor: Number(totais?.valor ?? 0),
      devolvidas: Number(devolvidas?.pecas ?? 0),
      porVendedora: porVendedora.map((r) => ({
        nome: r.nome ?? 'sem vendedora',
        pecas: Number(r.pecas),
        valor: Number(r.valor),
      })),
      linhas: linhas.map((l) => ({
        codigoErp: l.codigo_erp,
        descricao: l.descricao,
        valorUnitario: Number(l.valor_unitario),
        quantidade: Number(l.quantidade),
        quando: l.quando,
        clienteNome: l.cliente_nome,
        vendedoraNome: l.vendedora_nome,
      })),
      totalDeLinhas: Number(linhas[0]?.total ?? 0),
    };
  }

  async itensMaisVendidos(
    janela: JanelaDeVendas,
    limite: number,
    vendedoraId?: string | null,
    familia?: string | null,
  ): Promise<ItemMaisVendido[]> {
    // SO AS SAIDAS. A devolucao nao abate item por item de proposito: ela
    // volta o documento inteiro, e descontar a peca devolvida de "o que mais
    // saiu" misturaria duas perguntas. O resumo ja mostra o valor devolvido.
    const linhas = await this.ds.query<
      {
        produto_id: string;
        codigo_erp: string | null;
        descricao: string | null;
        familia: string | null;
        quantidade: string;
        valor: string;
      }[]
    >(
      `
      SELECT p.id                                    AS produto_id,
             p.codigo_erp                            AS codigo_erp,
             p.descricao_etiqueta                    AS descricao,
             p.familia                               AS familia,
             sum(i.quantidade)                       AS quantidade,
             sum(i.quantidade * i.valor_unitario)    AS valor
        FROM movimentacoes_itens i
        JOIN movimentacoes m ON m.id = i.movimentacao_id
        JOIN produtos p      ON p.id = i.produto_id
       WHERE m.ativo
         AND ${ehVenda('m')}
         AND i.ativo
         AND m.data_movimentacao >= $1
         AND m.data_movimentacao <= $2
         AND ($4::uuid IS NULL OR m.vendedora_id = $4::uuid)
         -- A familia casa por IGUALDADE sem caixa, e nao por LIKE: no catalogo
         -- ela e um rotulo fechado ('BRINCO', 'ANEL'), e um LIKE faria
         -- "anel" tambem trazer "PAINEL" se um dia existir.
         AND ($5::text IS NULL OR upper(p.familia) = upper($5::text))
       GROUP BY p.id, p.codigo_erp, p.descricao_etiqueta, p.familia
       ORDER BY valor DESC
       LIMIT $3
      `,
      [janela.de, janela.ate, limite, vendedoraId ?? null, familia ?? null],
    );

    return linhas.map((l) => ({
      produtoId: l.produto_id,
      codigoErp: l.codigo_erp,
      descricao: l.descricao,
      familia: l.familia,
      quantidade: Number(l.quantidade),
      valor: Number(l.valor),
    }));
  }

  /**
   * AS VENDAS PELO CAMPO `cor` DA PECA — 16/11/2026.
   *
   * MESMA CLAUSULA DO `itensMaisVendidos` logo acima: so as SAIDAS, e a
   * devolucao nao abate item por item. Ela volta o documento inteiro, e
   * descontar a peca devolvida de "o que mais saiu" misturaria duas
   * perguntas.
   *
   * A ETIQUETA ENTRA NO GROUP BY, e sobe a cardinalidade de 17 linhas para
   * ~1.500. E de proposito: ela e a SEGUNDA FONTE do metal, e agrupar sem
   * ela perderia a ligacao. Continua sendo um agregado sobre 2.383 itens.
   *
   * NAO HA REGRA DE NEGOCIO AQUI. Quem diz o que e ouro branco e o
   * dicionario, no caso de uso — esta casa nao tem teste de repositorio.
   */
  async vendasPorMetal(
    janela?: JanelaDeVendas,
    vendedoras: string[] | null = null,
  ): Promise<VendasPorCor[]> {
    const linhas = await this.ds.query<
      {
        cor: string | null;
        etiqueta: string | null;
        quantidade: string;
        valor: string;
      }[]
    >(
      `
      SELECT p.cor                                AS cor,
             p.descricao_etiqueta                 AS etiqueta,
             sum(i.quantidade)                    AS quantidade,
             sum(i.quantidade * i.valor_unitario) AS valor
        FROM movimentacoes_itens i
        JOIN movimentacoes m ON m.id = i.movimentacao_id
        JOIN produtos p      ON p.id = i.produto_id
       WHERE m.ativo
         AND ${ehVenda('m')}
         AND i.ativo
         AND ($1::timestamptz IS NULL OR m.data_movimentacao >= $1)
         AND ($2::timestamptz IS NULL OR m.data_movimentacao <= $2)
         -- O RECORTE DE VENDEDORAS (17/11/2026): NULL e a loja inteira,
         -- lista vazia nao devolve nada, e e isso que se quer.
         AND ($3::uuid[] IS NULL OR m.vendedora_id = ANY($3::uuid[]))
       GROUP BY p.cor, p.descricao_etiqueta
      `,
      [janela?.de ?? null, janela?.ate ?? null, vendedoras],
    );

    return linhas.map((l) => ({
      cor: l.cor,
      etiqueta: l.etiqueta,
      quantidade: Number(l.quantidade),
      valor: Number(l.valor),
    }));
  }

  /**
   * A QUEBRA POR TIPO DE PEÇA, COM OS DOIS RECORTES — 16/11/2026.
   *
   * ====================================================================
   * UMA VARREDURA, DOIS ANOS.
   *
   * O `WHERE` abre para a UNIÃO das duas janelas e o `FILTER` separa cada
   * uma. É o mesmo arranjo do `compararPeriodoNosAnos` (29/09), e o motivo
   * é o mesmo: comparar ano com ano em duas chamadas deixa a subtração
   * para quem chamou, e o corte no mesmo dia vira promessa em vez de fato.
   *
   * SEM `anterior`, as colunas de comparação saem zeradas e ninguém olha.
   * ====================================================================
   *
   * `upper(left(codigo_erp, 2))` — existe UMA peça cadastrada com `br`
   * minúsculo, e sem o `upper` ela viraria um tipo só dela.
   */
  async vendasPorTipo(
    janela?: JanelaDeVendas,
    anterior?: JanelaDeVendas,
    vendedoras: string[] | null = null,
  ): Promise<VendasPorTipoCru[]> {
    const linhas = await this.ds.query<
      {
        categoria: string | null;
        codigo_erp: string | null;
        familia: string | null;
        quantidade: string;
        valor: string;
        quantidade_anterior: string;
        valor_anterior: string;
      }[]
    >(
      `
      SELECT p.categoria                   AS categoria,
             upper(left(p.codigo_erp, 2))  AS codigo_erp,
             p.familia                     AS familia,
             COALESCE(sum(i.quantidade) FILTER (
               WHERE $1::timestamptz IS NULL
                  OR (m.data_movimentacao >= $1 AND m.data_movimentacao <= $2)
             ), 0)                                               AS quantidade,
             COALESCE(sum(i.quantidade * i.valor_unitario) FILTER (
               WHERE $1::timestamptz IS NULL
                  OR (m.data_movimentacao >= $1 AND m.data_movimentacao <= $2)
             ), 0)                                               AS valor,
             COALESCE(sum(i.quantidade) FILTER (
               WHERE $3::timestamptz IS NOT NULL
                 AND m.data_movimentacao >= $3 AND m.data_movimentacao <= $4
             ), 0)                                     AS quantidade_anterior,
             COALESCE(sum(i.quantidade * i.valor_unitario) FILTER (
               WHERE $3::timestamptz IS NOT NULL
                 AND m.data_movimentacao >= $3 AND m.data_movimentacao <= $4
             ), 0)                                          AS valor_anterior
        FROM movimentacoes_itens i
        JOIN movimentacoes m ON m.id = i.movimentacao_id
        JOIN produtos p      ON p.id = i.produto_id
       WHERE m.ativo
         AND ${ehVenda('m')}
         AND i.ativo
         AND (
              $1::timestamptz IS NULL
           OR (m.data_movimentacao >= $1 AND m.data_movimentacao <= $2)
           OR ($3::timestamptz IS NOT NULL
               AND m.data_movimentacao >= $3 AND m.data_movimentacao <= $4)
         )
         -- O RECORTE DE VENDEDORAS (17/11/2026): NULL e a loja inteira,
         -- lista vazia nao devolve nada, e e isso que se quer.
         AND ($5::uuid[] IS NULL OR m.vendedora_id = ANY($5::uuid[]))
       GROUP BY p.categoria, upper(left(p.codigo_erp, 2)), p.familia
      `,
      [
        janela?.de ?? null,
        janela?.ate ?? null,
        anterior?.de ?? null,
        anterior?.ate ?? null,
        vendedoras,
      ],
    );

    return linhas.map((l) => ({
      categoria: l.categoria,
      codigoErp: l.codigo_erp,
      familia: l.familia,
      quantidade: Number(l.quantidade),
      valor: Number(l.valor),
      quantidadeAnterior: Number(l.quantidade_anterior),
      valorAnterior: Number(l.valor_anterior),
    }));
  }

  /**
   * A QUEBRA POR PEDRA — 16/11/2026.
   *
   * AS DUAS FONTES ENTRAM NO `GROUP BY`, e nenhuma delas basta: medido nas
   * 582 peças vendidas em 2026, juntas reconhecem pedra em 337 — o campo
   * sozinho perderia 43 peças, a etiqueta sozinha perderia 49.
   */
  async vendasPorPedra(
    janela?: JanelaDeVendas,
    anterior?: JanelaDeVendas,
    porVendedora = false,
    vendedoras: string[] | null = null,
  ): Promise<VendasPorPedraCru[]> {
    const linhas = await this.ds.query<
      {
        vendedora_id: string | null;
        vendedora: string | null;
        tipo_pedra: string | null;
        etiqueta: string | null;
        quantidade: string;
        valor: string;
        quantidade_anterior: string;
        valor_anterior: string;
      }[]
    >(
      `
      SELECT CASE WHEN $3::boolean THEN v.id   END AS vendedora_id,
             CASE WHEN $3::boolean THEN v.nome END AS vendedora,
             p.tipo_pedra           AS tipo_pedra,
             p.descricao_etiqueta   AS etiqueta,
             COALESCE(sum(i.quantidade) FILTER (
               WHERE $1::timestamptz IS NULL
                  OR (m.data_movimentacao >= $1 AND m.data_movimentacao <= $2)
             ), 0)                                               AS quantidade,
             COALESCE(sum(i.quantidade * i.valor_unitario) FILTER (
               WHERE $1::timestamptz IS NULL
                  OR (m.data_movimentacao >= $1 AND m.data_movimentacao <= $2)
             ), 0)                                               AS valor,
             COALESCE(sum(i.quantidade) FILTER (
               WHERE $4::timestamptz IS NOT NULL
                 AND m.data_movimentacao >= $4 AND m.data_movimentacao <= $5
             ), 0)                                     AS quantidade_anterior,
             COALESCE(sum(i.quantidade * i.valor_unitario) FILTER (
               WHERE $4::timestamptz IS NOT NULL
                 AND m.data_movimentacao >= $4 AND m.data_movimentacao <= $5
             ), 0)                                          AS valor_anterior
        FROM movimentacoes_itens i
        JOIN movimentacoes m ON m.id = i.movimentacao_id
        JOIN produtos p      ON p.id = i.produto_id
        LEFT JOIN vendedoras v ON v.id = m.vendedora_id
       WHERE m.ativo
         AND ${ehVenda('m')}
         AND i.ativo
         AND (
              $1::timestamptz IS NULL
           OR (m.data_movimentacao >= $1 AND m.data_movimentacao <= $2)
           OR ($4::timestamptz IS NOT NULL
               AND m.data_movimentacao >= $4 AND m.data_movimentacao <= $5)
         )
         -- O RECORTE DE VENDEDORAS (17/11/2026): NULL e a loja inteira,
         -- lista vazia nao devolve nada, e e isso que se quer.
         AND ($6::uuid[] IS NULL OR m.vendedora_id = ANY($6::uuid[]))
       GROUP BY 1, 2, p.tipo_pedra, p.descricao_etiqueta
      `,
      [
        janela?.de ?? null,
        janela?.ate ?? null,
        porVendedora,
        anterior?.de ?? null,
        anterior?.ate ?? null,
        vendedoras,
      ],
    );

    return linhas.map((l) => ({
      vendedoraId: l.vendedora_id,
      vendedora: l.vendedora,
      tipoPedra: l.tipo_pedra,
      etiqueta: l.etiqueta,
      quantidade: Number(l.quantidade),
      valor: Number(l.valor),
      quantidadeAnterior: Number(l.quantidade_anterior),
      valorAnterior: Number(l.valor_anterior),
    }));
  }

  async rankingPorFamilia(
    janela: JanelaDeVendas,
    familia: string,
    prefixos: string[] | null,
    limite: number,
  ): Promise<VendedoraPorFamilia[]> {
    // ====================================================================
    // SO AS SAIDAS — mudou em 02/10/2026, e agora os tres rankings contam
    // igual (este, o `itensMaisVendidos` e as pecas do `rankingDeVendedoras`).
    //
    // ATE HOJE A DEVOLUCAO ABATIA AQUI, com o argumento de que "quem vendeu
    // dez e teve tres de volta vendeu sete". O argumento parece certo e
    // produzia linhas ilegiveis: perguntada quantos pingentes sairam em
    // setembro, a lista saiu
    //
    //     CAMILA BRITO:      6 pingentes
    //     YLKA FRANCK:       1 pingente
    //     KEYCIANE BARBOSA: -1 pingentes
    //
    // e a agente simplesmente APAGOU a terceira ao responder — "-1 pingente
    // vendido" nao tem leitura possivel numa pergunta sobre o que foi
    // vendido. O numero que ela deu (7) era o bruto; somando a lista como ela
    // veio, daria 6. A regua liquida fazia a resposta nao poder bater com a
    // lista que a produziu.
    //
    // A REGRA DO LUCAS, em 02/10: "se e vendas, nao entra devolucao; se
    // vendeu, ok". Quem so devolveu no recorte nao vendeu nada, entao nao
    // aparece num ranking de quem vendeu — e some por construcao, pelo filtro
    // `m.saida`, sem precisar de um HAVING para expulsar negativo.
    //
    // A DEVOLUCAO NAO FICA SEM DONO: ela e pergunta propria ("quantas
    // devolucoes esse mes"), e no panorama da equipe ela viaja ao lado da
    // vendedora. O que ela nao faz mais e se disfarcar de venda negativa.
    // ====================================================================
    const linhas = await this.ds.query<
      {
        vendedora_id: string;
        nome: string;
        quantidade: string;
        valor: string;
      }[]
    >(
      `
      SELECT v.id   AS vendedora_id,
             v.nome AS nome,
             COALESCE(sum(i.quantidade), 0)                      AS quantidade,
             COALESCE(sum(i.quantidade * i.valor_unitario), 0)   AS valor
        FROM movimentacoes_itens i
        JOIN movimentacoes m ON m.id = i.movimentacao_id
        JOIN produtos p      ON p.id = i.produto_id
        JOIN vendedoras v    ON v.id = m.vendedora_id
       WHERE m.ativo
         AND i.ativo
         -- A LINHA QUE DEFINE A PERGUNTA. Ver o bloco acima.
         AND ${ehVenda('m')}
         AND m.data_movimentacao >= $1
         AND m.data_movimentacao <= $2
         AND (
           -- O TIPO DA PECA, E NAO A COLUNA "familia" — 16/11/2026.
           --
           -- RIVEIRA são 73 colares e 17 pulseiras; SOLITARIO são 29
           -- brincos, 13 colares, 8 anéis. Casando por igualdade na
           -- "familia", essas pecas sumiam da conta do tipo delas: 108
           -- colares em 2026 onde a verdade são 118.
           --
           -- SEM PREFIXO a regra antiga vale inteira, e é o que mantém
           -- "quantas rivieras" e "quantos vasos" funcionando.
           CASE WHEN $5::text[] IS NULL
                THEN upper(p.familia) = upper($3::text)
                ELSE (p.categoria = 'JEWEL'
                      AND upper(left(p.codigo_erp, 2))
                            = ANY($5::text[]))
                  OR (COALESCE(p.categoria, '') <> 'JEWEL'
                      AND upper(p.familia) = upper($3::text))
           END
         )
       GROUP BY v.id, v.nome
      -- QUEM SO DEVOLVEU NO PERIODO FICA DE FORA: sem esta linha ela
      -- apareceria com quantidade negativa no ranking de "quem mais vende",
      -- que e verdade sobre o saldo e absurdo como resposta.
      HAVING COALESCE(sum(i.quantidade) FILTER (WHERE ${ehVenda('m')}), 0)
               - COALESCE(sum(i.quantidade) FILTER (WHERE ${ehDevolucao('m')}), 0) > 0
       ORDER BY quantidade DESC, valor DESC
       LIMIT $4
      `,
      [janela.de, janela.ate, familia, limite, prefixos],
    );

    return linhas.map((l) => ({
      vendedoraId: l.vendedora_id,
      nome: l.nome,
      quantidade: Number(l.quantidade),
      valor: Number(l.valor),
    }));
  }
  /**
   * O mesmo mes, ano a ano — 29/09/2026.
   *
   * ====================================================================
   * DOIS TOTAIS NUMA VARREDURA SO.
   *
   * `FILTER` da os dois recortes — ate o dia e o mes inteiro — lendo a
   * tabela uma vez. Duas consultas dariam o mesmo e leriam duas vezes o
   * historico inteiro, que e o que esta consulta atravessa por definicao.
   *
   * A DEVOLUCAO ABATE: `saida` menos `entrada`, a mesma regra do `resumo`.
   * Um mes com muita devolucao aparecendo inflado tornaria a comparacao
   * entre anos pior que nao ter comparacao.
   *
   * `$2::int IS NULL` (sem corte) faz o FILTER passar tudo, e os dois
   * totais voltam iguais — que e o comportamento certo para mes fechado.
   * ====================================================================
   */
  async compararMesNosAnos(
    mes: number,
    dia: number | null,
    vendedoraId: string | null,
  ): Promise<ComparacaoAnual[]> {
    const linhas = await this.ds.query<
      {
        ano: string;
        receita: string;
        quantidade: string;
        receita_fechada: string;
      }[]
    >(
      `
      SELECT extract(year from m.data_movimentacao)::int AS ano,

             COALESCE(sum(m.valor) FILTER (
               WHERE ${ehVenda('m')}
                 AND ($2::int IS NULL OR extract(day from m.data_movimentacao) <= $2::int)
             ), 0)
             - COALESCE(sum(m.valor) FILTER (
               WHERE ${ehDevolucao('m')}
                 AND ($2::int IS NULL OR extract(day from m.data_movimentacao) <= $2::int)
             ), 0) AS receita,

             count(*) FILTER (
               WHERE ${ehVenda('m')}
                 AND ($2::int IS NULL OR extract(day from m.data_movimentacao) <= $2::int)
             ) AS quantidade,

             COALESCE(sum(m.valor) FILTER (WHERE ${ehVenda('m')}), 0)
             - COALESCE(sum(m.valor) FILTER (WHERE ${ehDevolucao('m')}), 0) AS receita_fechada

        FROM movimentacoes m
       WHERE m.ativo
         AND extract(month from m.data_movimentacao) = $1
         AND ($3::uuid IS NULL OR m.vendedora_id = $3::uuid)
       GROUP BY 1
       ORDER BY 1 DESC
      `,
      [mes, dia, vendedoraId],
    );

    return linhas.map(paraComparacao);
  }

  /**
   * O mesmo (mes, dia) inicial e final, em cada ano.
   *
   * A COMPARACAO DE TUPLA `(mes, dia) BETWEEN (m1,d1) AND (m2,d2)` e o que
   * torna isto uma consulta so. Escrever a mao — "mes maior, ou mes igual e
   * dia maior ou igual" — daria o mesmo plano e quatro linhas de condicao
   * onde e facil trocar um `>` por `>=` sem ninguem notar.
   *
   * Intervalo que vira o ano ja foi recusado no caso de uso: aqui ele
   * simplesmente nao casaria com nada, e devolver vazio esconderia o motivo.
   */
  async compararPeriodoNosAnos(
    inicio: { mes: number; dia: number },
    fim: { mes: number; dia: number },
    vendedoraId: string | null,
  ): Promise<ComparacaoAnual[]> {
    const linhas = await this.ds.query<
      {
        ano: string;
        receita: string;
        quantidade: string;
        receita_fechada: string;
      }[]
    >(
      `
      SELECT extract(year from m.data_movimentacao)::int AS ano,
             COALESCE(sum(m.valor) FILTER (WHERE ${ehVenda('m')}), 0)
             - COALESCE(sum(m.valor) FILTER (WHERE ${ehDevolucao('m')}), 0) AS receita,
             count(*) FILTER (WHERE ${ehVenda('m')}) AS quantidade,
             COALESCE(sum(m.valor) FILTER (WHERE ${ehVenda('m')}), 0)
             - COALESCE(sum(m.valor) FILTER (WHERE ${ehDevolucao('m')}), 0) AS receita_fechada
        FROM movimentacoes m
       WHERE m.ativo
         AND (extract(month from m.data_movimentacao),
              extract(day   from m.data_movimentacao))
             BETWEEN ($1::int, $2::int) AND ($3::int, $4::int)
         AND ($5::uuid IS NULL OR m.vendedora_id = $5::uuid)
       GROUP BY 1
       ORDER BY 1 DESC
      `,
      [inicio.mes, inicio.dia, fim.mes, fim.dia, vendedoraId],
    );

    return linhas.map(paraComparacao);
  }

  async rankingPorFamiliaNoMes(
    mes: number,
    familia: string,
    prefixos: string[] | null,
    porAno: number,
  ): Promise<VendedoraPorFamiliaNoAno[]> {
    // ====================================================================
    // O `ROW_NUMBER` E O QUE FAZ O "TOP N POR ANO".
    //
    // Sem ele, um `LIMIT` cortaria o ranking INTEIRO e nao o de cada ano: os
    // dez primeiros poderiam ser todos de 2025, e 2023 sumiria da resposta
    // sem nada dizer. A pergunta e "quem ganhou em cada outubro", entao o
    // corte tem de ser por ano.
    //
    // SO AS SAIDAS, pelo mesmo motivo do `rankingPorFamilia` (02/10/2026).
    // O `HAVING > 0` que existia aqui ja dizia a verdade pela metade: ele
    // expulsava quem fechava negativo, mas quem vendia dez e devolvia tres
    // continuava contando sete num ranking chamado "quem mais vendeu". Com o
    // filtro `m.saida` o HAVING fica sem funcao — quem nao vendeu nao tem
    // linha para ser expulsa.
    // ====================================================================
    const linhas = await this.ds.query<
      {
        ano: string;
        vendedora_id: string;
        nome: string;
        quantidade: string;
        valor: string;
      }[]
    >(
      `
      WITH por_ano AS (
        SELECT extract(year from m.data_movimentacao)::int AS ano,
               v.id   AS vendedora_id,
               v.nome AS nome,
               COALESCE(sum(i.quantidade), 0)                    AS quantidade,
               COALESCE(sum(i.quantidade * i.valor_unitario), 0) AS valor
          FROM movimentacoes_itens i
          JOIN movimentacoes m ON m.id = i.movimentacao_id
          JOIN produtos p      ON p.id = i.produto_id
          JOIN vendedoras v    ON v.id = m.vendedora_id
         WHERE m.ativo
           AND i.ativo
           -- A LINHA QUE DEFINE A PERGUNTA. Ver o bloco acima.
           AND ${ehVenda('m')}
           AND extract(month from m.data_movimentacao) = $1
           AND (
             -- O TIPO DA PECA, E NAO A COLUNA "familia" — 16/11/2026.
             --
             -- RIVEIRA são 73 colares e 17 pulseiras; SOLITARIO são 29
             -- brincos, 13 colares, 8 anéis. Casando por igualdade na
             -- "familia", essas pecas sumiam da conta do tipo delas: 108
             -- colares em 2026 onde a verdade são 118.
             --
             -- SEM PREFIXO a regra antiga vale inteira, e é o que mantém
             -- "quantas rivieras" e "quantos vasos" funcionando.
             CASE WHEN $4::text[] IS NULL
                  THEN upper(p.familia) = upper($2::text)
                  ELSE (p.categoria = 'JEWEL'
                        AND upper(left(p.codigo_erp, 2))
                              = ANY($4::text[]))
                    OR (COALESCE(p.categoria, '') <> 'JEWEL'
                        AND upper(p.familia) = upper($2::text))
             END
           )
         GROUP BY 1, 2, 3
      )
      SELECT ano, vendedora_id, nome, quantidade, valor
        FROM (
          SELECT *,
                 row_number() OVER (
                   PARTITION BY ano ORDER BY quantidade DESC, valor DESC
                 ) AS posicao
            FROM por_ano
        ) r
       WHERE r.posicao <= $3
       ORDER BY ano DESC, quantidade DESC
      `,
      [mes, familia, porAno, prefixos],
    );

    return linhas.map((l) => ({
      ano: Number(l.ano),
      vendedoraId: l.vendedora_id,
      nome: l.nome,
      quantidade: Number(l.quantidade),
      valor: Number(l.valor),
    }));
  }
}

/**
 * O agregado do Postgres chega como string.
 *
 * `receitaFechada` vira `null` quando e igual a `receita` — nao houve corte,
 * e devolver o mesmo numero duas vezes faria quem le achar que ha dois dados.
 */
function paraComparacao(l: {
  ano: string;
  receita: string;
  quantidade: string;
  receita_fechada: string;
}): ComparacaoAnual {
  const receita = Math.round(Number(l.receita));
  const fechada = Math.round(Number(l.receita_fechada));
  return {
    ano: Number(l.ano),
    receita,
    quantidade: Number(l.quantidade),
    receitaFechada: fechada === receita ? null : fechada,
  };
}
