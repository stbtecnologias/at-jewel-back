import type { EscopoDeCliente } from '../../../../domain/ports/repositories/cliente-repository.port';

/**
 * OS PEDACOS DE SQL QUE O ESCOPO VIRA — 02/12/2026.
 *
 * Duas perguntas, dois pedacos: `clientes` escolhe QUEM entra na lista,
 * `vendas` escolhe QUAIS VENDAS contam. Os dois ja vem com o `AND` na frente,
 * para serem interpolados direto, e vazios quando o caso nao recorta aquilo.
 */
export interface RecorteDoEscopo {
  /** Vai no WHERE de `clientes`. Vazio em LOJA e em VENDI_EU. */
  clientes: string;
  /** Vai DENTRO do JOIN de `movimentacoes`. Vazio em LOJA e em CARTEIRA. */
  vendas: string;
  /**
   * So em VENDI_EU: a lista e "quem comprou comigo", entao o cliente sem
   * venda minha NAO entra — quem usa `LEFT JOIN` tem de trocar por `JOIN`.
   *
   * Sem isto, a consulta da fidelidade devolveria a base inteira para a
   * vendedora, quase toda como "Sem compras": o `recorte.vendas` filtraria o
   * join e o `WHERE` nao restringiria ninguem.
   */
  exigeVenda: boolean;
}

/**
 * ==========================================================================
 * O `$n` SAI DO TAMANHO DO ARRAY, e por isso `params` ENTRA E SAI MUDADO.
 *
 * E o mesmo jeito que as consultas de cliente ja montam os parametros, em
 * pedacos, cada uma numerando pelo que ja empurrou. Receber o array e empurrar
 * nele mantem a numeracao certa seja qual for a ordem em que os pedacos
 * aparecem no SQL.
 * ==========================================================================
 *
 * A VENDA LIGA PELO UUID (`movimentacoes.vendedora_id`), e a carteira pelo
 * codigo do ERP (`clientes.vendedora_codigo_erp`). Sao campos diferentes, com
 * valores diferentes — `'005'` contra `'9b0d...'` —, e trocar um pelo outro
 * nao da erro: devolve numero. Aqui cada um so pode sair do campo certo
 * porque o tipo de cada caso so carrega o que aquele caso usa.
 */
export function recorteDoEscopo(
  escopo: EscopoDeCliente,
  params: unknown[],
  aliasCliente = 'c',
  aliasVenda = 'v',
): RecorteDoEscopo {
  const daCarteira = (codigoErp: string): string => {
    params.push(codigoErp);
    return `AND ${aliasCliente}.vendedora_codigo_erp = $${params.length}`;
  };
  const daVenda = (vendedoraId: string): string => {
    params.push(vendedoraId);
    return `AND ${aliasVenda}.vendedora_id = $${params.length}`;
  };

  switch (escopo.tipo) {
    case 'LOJA':
      return { clientes: '', vendas: '', exigeVenda: false };

    case 'CARTEIRA':
      return {
        clientes: daCarteira(escopo.vendedoraCodigoErp),
        vendas: '',
        exigeVenda: false,
      };

    case 'CARTEIRA_POR_MIM':
      // A ORDEM IMPORTA: o cliente primeiro, a venda depois — e os dois
      // numerados na ordem em que forem empurrados, nao na que aparecem no SQL.
      return {
        clientes: daCarteira(escopo.vendedoraCodigoErp),
        vendas: daVenda(escopo.vendedoraId),
        exigeVenda: false,
      };

    case 'VENDI_EU':
      return {
        clientes: '',
        vendas: daVenda(escopo.vendedoraId),
        exigeVenda: true,
      };
  }
}
