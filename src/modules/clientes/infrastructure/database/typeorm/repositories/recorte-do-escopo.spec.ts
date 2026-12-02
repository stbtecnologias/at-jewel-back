import { recorteDoEscopo } from './recorte-do-escopo';

/**
 * O TRADUTOR DO ESCOPO — 02/12/2026.
 *
 * ==========================================================================
 * O QUE ESTE ARQUIVO PROTEGE.
 *
 * 1. CADA CASO RECORTA O QUE DIZ QUE RECORTA. `CARTEIRA` escolhe clientes e
 *    não toca na venda; `VENDI_EU` escolhe vendas e não toca no cliente;
 *    `CARTEIRA_POR_MIM` faz as duas. Trocar um pelo outro devolve número, e
 *    não erro — foi assim que a primeira medição do desenho deu "100% não é
 *    dela" para todas as vendedoras.
 *
 * 2. O `$n` SEGUE A ORDEM DO ARRAY. As consultas montam `params` em pedaços,
 *    e a numeração sai do tamanho dele. Um `$1` escrito onde o valor é o
 *    segundo não quebra: filtra pela coisa errada, calado.
 *
 * 3. `exigeVenda` SÓ EM `VENDI_EU`. É o que faz a fidelidade trocar o
 *    `LEFT JOIN` por `JOIN`. Sem isso, a base inteira entra na lista da
 *    vendedora, quase toda como "Sem compras".
 * ==========================================================================
 */
describe('o recorte do escopo', () => {
  it('LOJA não recorta nada', () => {
    const params: unknown[] = [];

    expect(recorteDoEscopo({ tipo: 'LOJA' }, params)).toEqual({
      clientes: '',
      vendas: '',
      exigeVenda: false,
    });
    expect(params).toEqual([]);
  });

  it('CARTEIRA recorta o cliente e não a venda', () => {
    const params: unknown[] = ['ja-estava'];

    expect(
      recorteDoEscopo(
        { tipo: 'CARTEIRA', vendedoraCodigoErp: '005' },
        params,
      ),
    ).toEqual({
      clientes: 'AND c.vendedora_codigo_erp = $2',
      vendas: '',
      exigeVenda: false,
    });
    expect(params).toEqual(['ja-estava', '005']);
  });

  it('CARTEIRA_POR_MIM recorta os dois, e numera na ordem', () => {
    const params: unknown[] = [];

    expect(
      recorteDoEscopo(
        {
          tipo: 'CARTEIRA_POR_MIM',
          vendedoraCodigoErp: '005',
          vendedoraId: 'uuid-keyciane',
        },
        params,
      ),
    ).toEqual({
      clientes: 'AND c.vendedora_codigo_erp = $1',
      vendas: 'AND v.vendedora_id = $2',
      exigeVenda: false,
    });
    expect(params).toEqual(['005', 'uuid-keyciane']);
  });

  it('VENDI_EU recorta só a venda, e exige que ela exista', () => {
    const params: unknown[] = [];

    expect(
      recorteDoEscopo({ tipo: 'VENDI_EU', vendedoraId: 'uuid-keyciane' }, params),
    ).toEqual({
      clientes: '',
      vendas: 'AND v.vendedora_id = $1',
      exigeVenda: true,
    });
    expect(params).toEqual(['uuid-keyciane']);
  });

  it('respeita os apelidos de tabela', () => {
    const recorte = recorteDoEscopo(
      {
        tipo: 'CARTEIRA_POR_MIM',
        vendedoraCodigoErp: '005',
        vendedoraId: 'uuid-keyciane',
      },
      [],
      'cl',
      'm',
    );

    expect(recorte.clientes).toBe('AND cl.vendedora_codigo_erp = $1');
    expect(recorte.vendas).toBe('AND m.vendedora_id = $2');
  });

  /**
   * A VENDA LIGA PELO UUID, NUNCA PELO CÓDIGO DO ERP — D8 do desenho.
   *
   * `movimentacoes` tem as duas colunas, e as duas estão preenchidas: medido
   * em 02/12, as 1.729 vendas da cópia concordam, zero divergências. O UUID é
   * a coluna que todo número "do que ela vendeu" já usa — o `consultar_vendas`
   * inclusive —, e é isso que faz a soma da lista bater com a dele.
   */
  it('a venda nunca é filtrada por vendedora_id_erp', () => {
    const recorte = recorteDoEscopo(
      { tipo: 'VENDI_EU', vendedoraId: 'uuid-keyciane' },
      [],
    );

    expect(recorte.vendas).not.toContain('vendedora_id_erp');
  });
});
