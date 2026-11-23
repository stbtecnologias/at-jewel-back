import type { DataSource } from 'typeorm';
import { VendasMovimentacaoRepository } from './vendas-movimentacao.repository';

/**
 * O "EM ABERTO" DA AGENTE PASSA A CONTAR PEÇA — 23/11/2026.
 *
 * ==========================================================================
 * ELA DIZIA "146 PEÇAS" CONTANDO PRODUTOS.
 *
 * A consulta agrupa por `produto_id` e devolvia `count(*)`: o número que a
 * Anastasia chamava de peças era a quantidade de PRODUTOS com saldo
 * positivo. A peça é `saiu − voltou − vendida`, que a consulta calculava no
 * `WHERE` e jogava fora.
 *
 * São 147 peças em 146 produtos, e sempre foi a mesma: o PIERCING 40PTS saiu
 * 17 e voltou 15, com DUAS fora. É o único produto da base com mais de uma
 * peça em aberto — por isso o erro passou cinco dias sem aparecer.
 *
 * E O VALOR ERA O `max` DA LINHA. `max(quantidade * valor_unitario)` é o
 * maior total de linha que aquele produto já teve em qualquer movimento de
 * consignação, ida ou volta, qualquer época. Não tem relação com quantas
 * peças estão fora agora:
 *
 *   ANEL FANCY RETANGULAR   saiu 2, voltou 1, 1 fora
 *     pelo max       R$ 99.000,00   (a linha do lote de duas)
 *     saldo x unit   R$ 39.900,00   (a peça que está na rua)
 *
 *   PIERCING 40PTS          saiu 17, voltou 15, 2 fora
 *     pelo max       R$ 49.900,00   (uma linha de uma peça só)
 *     saldo x unit   R$ 99.800,00   (as duas que estão na rua)
 *
 * Erra para os dois lados. Na base inteira dava R$ 188.444 a mais.
 *
 * A TELA JÁ NASCEU CERTA em 19/11; a ferramenta não. Este arquivo é o que
 * fecha a diferença.
 * ==========================================================================
 *
 * AS DUAS COLUNAS MUDAM JUNTAS, e isto não é zelo: a agente diz *"sendo N
 * que saíram neste período e M de meses anteriores"*, e o M sai de
 * `pecas − doPeriodo`. Consertar só uma das duas quebra a ponte — 147 − 110
 * daria 37, e os números parariam de fechar na cabeça de quem lê.
 */

/** Medido na cópia de produção em 23/11/2026, histórico inteiro. */
const MEDIDO = {
  pecas: 147,
  valor: 10217829,
  doPeriodo: 111,
  produtos: 146,
  valorPeloMax: 10406273,
};

function montar() {
  const query = jest
    .fn()
    // 1a chamada: o movimento do periodo.
    .mockResolvedValueOnce([
      {
        saidas: '69',
        valor_saidas: '26892660',
        pecas_saidas: '294',
        retornos: '80',
        valor_retornos: '25750228',
        pecas_retornos: '309',
      },
    ])
    // 2a chamada: a posicao em aberto.
    .mockResolvedValueOnce([
      { pecas: String(MEDIDO.pecas), valor: String(MEDIDO.valor), do_periodo: String(MEDIDO.doPeriodo) },
    ]);
  const repo = new VendasMovimentacaoRepository({ query } as unknown as DataSource);
  /**
   * O SQL da posicao em aberto (a segunda chamada), normalizado e SEM OS
   * COMENTARIOS: eles citam o defeito antigo pelo nome ("era count(*)...") e
   * fariam uma asserção de ausência falhar por causa da própria explicação.
   */
  const sqlDoAberto = () =>
    String(query.mock.calls[1][0])
      .replace(/--[^\n]*/g, ' ')
      .replace(/\s+/g, ' ');
  return { repo, query, sqlDoAberto };
}

const JANELA = { de: new Date('2026-11-01T00:00:00Z'), ate: new Date('2026-11-23T23:59:59Z') };

describe('o em aberto da ferramenta de consignacao', () => {
  it('as pecas saem da SOMA DO SALDO, e nao da contagem de linhas', async () => {
    const { repo, sqlDoAberto } = montar();

    await repo.consignacoes(JANELA);

    expect(sqlDoAberto()).toContain('sum(saldo)');
    // `count(*)` conta produto, porque a CTE agrupa por produto_id.
    expect(sqlDoAberto()).not.toContain('count(*)');
  });

  it('o valor e o saldo vezes o preco da ultima saida, e nao o max da linha', async () => {
    const { repo, sqlDoAberto } = montar();

    await repo.consignacoes(JANELA);

    expect(sqlDoAberto()).toContain('sum(saldo * unitario)');
    expect(sqlDoAberto()).not.toContain('max(i.quantidade * i.valor_unitario)');
  });

  /**
   * A PONTE TEM DE FECHAR: `pecas − doPeriodo` é o que a agente chama de "de
   * meses anteriores". Se `doPeriodo` continuar contando produto enquanto
   * `pecas` conta peça, a subtração mistura duas unidades.
   */
  it('o do_periodo esta na mesma unidade das pecas', async () => {
    const { repo, sqlDoAberto } = montar();

    await repo.consignacoes(JANELA);

    expect(sqlDoAberto()).toContain('sum(saldo) FILTER');
  });

  it('o saldo e nomeado uma vez e reaproveitado, em vez de repetido em cada coluna', async () => {
    const { repo, sqlDoAberto } = montar();

    await repo.consignacoes(JANELA);

    // A coluna `saldo` nasce numa CTE propria; sem ela, a mesma subtracao
    // apareceria tres vezes e sairiam de sincronia na primeira mudanca.
    expect(sqlDoAberto()).toMatch(/AS saldo/);
  });

  it('os tres numeros chegam como numero, e fecham entre si', async () => {
    const { repo } = montar();

    const r = await repo.consignacoes(JANELA);

    expect(r.emAberto).toEqual({
      pecas: MEDIDO.pecas,
      valor: MEDIDO.valor,
      doPeriodo: MEDIDO.doPeriodo,
    });
    // 147 = 111 do periodo + 36 de antes. Era a conta que nao fechava.
    expect(r.emAberto.pecas - r.emAberto.doPeriodo).toBe(36);
  });

  it('posicao vazia devolve zeros, e nao NaN', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const repo = new VendasMovimentacaoRepository({ query } as unknown as DataSource);

    const r = await repo.consignacoes(JANELA);

    expect(r.emAberto).toEqual({ pecas: 0, valor: 0, doPeriodo: 0 });
  });

  /**
   * A POSIÇÃO NÃO LEVA A JANELA. "Ainda fora hoje" é o histórico inteiro; a
   * janela entra só na ponte (`do_periodo`). Trocar isso faria o em aberto
   * responder ao período, que foi justamente o defeito que o Lucas apontou na
   * tela de Consignações em 19/11.
   */
  it('o recorte de vendedoras entra; a janela so serve a ponte', async () => {
    const { repo, query, sqlDoAberto } = montar();

    await repo.consignacoes(JANELA, ['vd-1']);

    expect(query.mock.calls[1][1]).toEqual([['vd-1'], JANELA.de, JANELA.ate]);
    // A janela aparece UMA vez na consulta da posicao: no filtro da ponte.
    expect(sqlDoAberto().match(/BETWEEN \$2 AND \$3/g)).toHaveLength(1);
  });
});
