import type { DataSource } from 'typeorm';
import { VendasDeMovimentacaoRepository } from './vendas-de-movimentacao.repository';

/**
 * O DETALHE DA VENDA — 22/12/2026.
 *
 * ==========================================================================
 * A ROTA DE DETALHE LIA A TABELA VAZIA.
 *
 * `GET /vendas/:id` chamava o `VENDA_REPOSITORY` -> tabela `vendas`, que tem
 * ZERO linhas desde 25/09/2026. Respondia 404 para toda venda que a tela
 * conseguia listar. O detalhe passa a sair da movimentacao, como a listagem.
 *
 * O TESTE QUE MAIS IMPORTA AQUI E O DO CUSTO. `produtos` guarda
 * `valor_custo`, `valor_compra` e `margem_percentual` na mesma linha de onde
 * sai a descricao da peca: um `SELECT p.*` entregaria os tres de graca. O
 * custo ja vazou por porta lateral duas vezes (28/09 e 01/10), e nas duas a
 * licao foi a mesma — um campo sensivel se protege em TODA porta por onde
 * ele sai, nao no serializador. Aqui a protecao e o SELECT nominal, e o
 * teste e uma assercao sobre o TEXTO da consulta: quebra no dia em que
 * alguem trocar as colunas nomeadas por `p.*`.
 *
 * O QUE DA PARA TESTAR AQUI: o texto da consulta, a numeracao dos parametros
 * e a traducao da linha crua. O mesmo molde do spec da consignacao.
 * ==========================================================================
 */

/** O cabecalho como o Postgres o devolve: decimal vira texto. */
function cabecalhoCru(over: Record<string, unknown> = {}) {
  return {
    id: '0d1b1f54-1111-4444-8888-aaaaaaaaaaaa',
    codigo_erp: '44321',
    numero: 44321,
    data_venda: new Date('2026-12-22T13:00:00Z'),
    status: 'concluida',
    ativo: true,
    operacao: 'VENDA',
    empresa: 'A.T JEWEL',
    cliente_id: 'c1',
    cliente_nome: 'UMA CLIENTE',
    vendedora_id: 'v1',
    vendedora_nome: 'UMA VENDEDORA',
    valor_total: '23841.00',
    desconto_total: '0.00',
    valor_sem_desconto: null,
    soma_dos_itens: '23841.00',
    ...over,
  };
}

/** Uma linha de item como o Postgres a devolve. */
function itemCru(over: Record<string, unknown> = {}) {
  return {
    n_item: 1,
    produto_id: '7c2e9a30-2222-4444-8888-bbbbbbbbbbbb',
    codigo_erp: 'PG26071',
    descricao: 'BRINCO 58DTS 1.54 CTS OA 18K',
    categoria: 'Brinco',
    quantidade: '2',
    valor_unitario: '11920.500000',
    desconto_valor: '0.000000',
    valor_unitario_sem_desconto: null,
    valor_total_item: '23841.00',
    ...over,
  };
}

/** Uma parcela como o Postgres a devolve. */
function pagamentoCru(over: Record<string, unknown> = {}) {
  return {
    n_parcela: 1,
    forma: 'Promissoria',
    valor: '23841.00',
    ...over,
  };
}

/**
 * `respostas` sao as respostas das chamadas a `query`, na ordem: cabecalho,
 * itens, pagamentos. Quem devolve cabecalho vazio nao chega as outras duas.
 */
function montar(respostas: unknown[][]) {
  const query = jest.fn();
  for (const r of respostas) query.mockResolvedValueOnce(r);
  query.mockResolvedValue([]);
  const repo = new VendasDeMovimentacaoRepository({ query } as unknown as DataSource);
  /** O SQL da chamada `n`, com os espacos normalizados. */
  const sql = (n = 0) => String(query.mock.calls[n][0]).replace(/\s+/g, ' ');
  /** Todo o SQL que a chamada disparou, junto. */
  const todoSql = () =>
    query.mock.calls.map((c) => String(c[0])).join(' ').replace(/\s+/g, ' ');
  const params = (n = 0) => query.mock.calls[n][1] as unknown[];
  return { repo, query, sql, todoSql, params };
}

/** O caso feliz: cabecalho + um item + uma parcela. */
function completo() {
  return montar([[cabecalhoCru()], [itemCru()], [pagamentoCru()]]);
}

describe('VendasDeMovimentacaoRepository.detalhe', () => {
  it('nao seleciona custo, compra nem margem do produto', async () => {
    const { repo, todoSql } = completo();

    await repo.detalhe('0d1b1f54-1111-4444-8888-aaaaaaaaaaaa');

    expect(todoSql()).not.toContain('valor_custo');
    expect(todoSql()).not.toContain('valor_compra');
    expect(todoSql()).not.toContain('margem_percentual');
    expect(todoSql()).not.toContain('p.*');
  });

  it('devolve null quando o documento nao existe, sem consultar itens', async () => {
    const { repo, query } = montar([[]]);

    const resultado = await repo.detalhe('nao-existe');

    expect(resultado).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('devolve null quando a vendedora do documento esta fora do recorte', async () => {
    const { repo, sql, params } = montar([[]]);

    const resultado = await repo.detalhe('m1', ['outra-vendedora']);

    expect(resultado).toBeNull();
    expect(sql(0)).toContain('m.vendedora_id = ANY');
    expect(params(0)).toEqual(['m1', ['outra-vendedora']]);
  });

  it('nao filtra por vendedora quando o recorte vem undefined', async () => {
    const { repo, sql, params } = completo();

    await repo.detalhe('m1');

    expect(sql(0)).not.toContain('m.vendedora_id = ANY');
    expect(params(0)).toEqual(['m1']);
  });

  it('traduz a linha crua do Postgres', async () => {
    const { repo } = completo();

    const venda = await repo.detalhe('0d1b1f54-1111-4444-8888-aaaaaaaaaaaa');

    expect(venda).toMatchObject({
      codigoErp: '44321',
      numero: 44321,
      status: 'concluida',
      ativo: true,
      operacao: 'VENDA',
      empresa: 'A.T JEWEL',
      clienteNome: 'UMA CLIENTE',
      vendedoraNome: 'UMA VENDEDORA',
      valorTotal: 23841,
      descontoTotal: 0,
      valorSemDesconto: null,
      somaDosItens: 23841,
    });
    expect(venda?.itens).toEqual([
      {
        nItem: 1,
        produtoId: '7c2e9a30-2222-4444-8888-bbbbbbbbbbbb',
        codigoErp: 'PG26071',
        descricao: 'BRINCO 58DTS 1.54 CTS OA 18K',
        categoria: 'Brinco',
        quantidade: 2,
        valorUnitario: 11920.5,
        descontoValor: 0,
        valorUnitarioSemDesconto: null,
        valorTotalItem: 23841,
      },
    ]);
    expect(venda?.pagamentos).toEqual([
      { nParcela: 1, forma: 'Promissoria', valor: 23841 },
    ]);
  });

  it('devolve itens e pagamentos vazios quando o documento nao tem nenhum', async () => {
    const { repo } = montar([
      [cabecalhoCru({ soma_dos_itens: null })],
      [],
      [],
    ]);

    const venda = await repo.detalhe('m1');

    expect(venda?.itens).toEqual([]);
    expect(venda?.pagamentos).toEqual([]);
    expect(venda?.somaDosItens).toBe(0);
  });

  it('mantem clienteNome nulo quando o documento nao tem cliente', async () => {
    const { repo } = montar([
      [cabecalhoCru({ cliente_id: null, cliente_nome: null })],
      [itemCru()],
      [pagamentoCru()],
    ]);

    const venda = await repo.detalhe('m1');

    expect(venda?.clienteId).toBeNull();
    expect(venda?.clienteNome).toBeNull();
  });

  it('mantem forma nula quando o pagamento nao casa com formas_pagamento', async () => {
    const { repo } = montar([
      [cabecalhoCru()],
      [itemCru()],
      [pagamentoCru({ forma: null })],
    ]);

    const venda = await repo.detalhe('m1');

    expect(venda?.pagamentos).toEqual([
      { nParcela: 1, forma: null, valor: 23841 },
    ]);
  });

  it('pede os itens ordenados por n_item e so os ativos', async () => {
    const { repo, sql } = completo();

    await repo.detalhe('m1');

    expect(sql(1)).toContain('ORDER BY i.n_item');
    expect(sql(1)).toContain('i.ativo');
    expect(sql(2)).toContain('mp.ativo');
  });
});
