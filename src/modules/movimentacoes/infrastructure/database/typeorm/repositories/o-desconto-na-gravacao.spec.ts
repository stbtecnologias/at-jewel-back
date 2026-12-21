import { Movimentacao } from '../../../../domain/entities/movimentacao.entity';
import { MovimentacaoItem } from '../../../../domain/entities/movimentacao-item.entity';
import { MovimentacaoRepository } from './movimentacao.repository';

/**
 * O MESMO TERCEIRO PORTAO, AGORA PARA O DESCONTO — 18/12/2026.
 *
 * ==========================================================================
 * POR QUE ESTE ARQUIVO EXISTE.
 *
 * Em 02/12 o conserto do `valorUnitario` quase nao fez nada: o DTO aceitava,
 * a coluna cabia, e o mapeamento para o ORM cortava o numero na ultima linha
 * antes do INSERT — em silencio, com 200 de resposta. `valor-unitario-na-
 * gravacao` nasceu disso.
 *
 * O desconto de 18/12 atravessa EXATAMENTE os mesmos tres portoes, e o
 * terceiro continua sendo o unico que nenhuma suite veria: a casa nao testa
 * repositorio, e um desconto gravado com duas casas em vez de seis, ou
 * gravado como ZERO onde deveria ser NULO, so apareceria em producao como
 * diferenca de centavo que ninguem liga a este commit.
 *
 * ==========================================================================
 * AS DUAS COISAS QUE ELE GUARDA.
 *
 * 1. A ESCALA. O desconto do item vem com seis casas, como o unitario — e
 *    pelo mesmo motivo: o rateio. `toFixed(2)` aqui repetiria 02/12.
 *
 * 2. NULO NAO E ZERO. Documento que chegou antes desta mudanca nao tem
 *    desconto NENHUM — e isso e diferente de ter desconto zero. Se o
 *    mapeamento trocar `null` por `0`, os dois leitores de analytics que
 *    hoje devolvem `0 AS descontoTotal` com o comentario "zero e medido, nao
 *    omissao" passarao a mentir sobre o historico inteiro.
 * ==========================================================================
 */
describe('o desconto na gravação', () => {
  /** Captura o que o repositório entrega ao ORM, sem banco nenhum. */
  function montar() {
    const itensCriados: Record<string, unknown>[] = [];
    const cabecalhosCriados: Record<string, unknown>[] = [];

    const itemRepo = {
      create: (x: Record<string, unknown>) => {
        itensCriados.push(x);
        return x;
      },
      save: async (rows: unknown[]) => rows,
      delete: async () => undefined,
    };
    const cabecalho = {
      id: 'mov-1',
      idErp: '000001691487',
      idErpBruto: '000001691487',
      numero: 3436,
      dataMovimentacao: new Date('2026-12-03T14:40:20Z'),
      operacaoId: null,
      operacaoIdErp: null,
      empresaId: null,
      empresaIdErp: null,
      grupoOrigemId: null,
      grupoOrigemIdErp: null,
      grupoDestinoId: null,
      grupoDestinoIdErp: null,
      entidadeOrigemIdErp: null,
      entidadeDestinoIdErp: null,
      entidadeOrigemId: null,
      entidadeDestinoId: null,
      clienteId: null,
      clienteIdErp: null,
      vendedoraId: null,
      vendedoraIdErp: null,
      valor: '57852.00',
      descontoValor: null,
      valorSemDesconto: null,
      entrada: false,
      saida: true,
      ativo: true,
      vendaId: null,
      recebidoEm: new Date(),
      criadoEm: new Date(),
      atualizadoEm: new Date(),
    };
    const movRepo = {
      findOne: async () => null,
      create: (x: Record<string, unknown>) => {
        cabecalhosCriados.push(x);
        return x;
      },
      save: async () => cabecalho,
      findOneByOrFail: async () => cabecalho,
      update: async () => undefined,
    };
    const pagRepo = {
      create: (x: unknown) => x,
      save: async (rows: unknown[]) => rows,
      delete: async () => undefined,
    };

    const manager = {
      getRepository: (entidade: { name: string }) =>
        entidade.name === 'MovimentacaoItemOrmEntity'
          ? itemRepo
          : entidade.name === 'MovimentacaoPagamentoOrmEntity'
            ? pagRepo
            : movRepo,
    };
    const dataSource = {
      transaction: async (fn: (m: unknown) => Promise<unknown>) => fn(manager),
    };

    return {
      repo: new MovimentacaoRepository(movRepo as never, dataSource as never),
      itensCriados,
      cabecalhosCriados,
    };
  }

  /** O documento de 18/12, com o item 2 — o que prova o "por unidade". */
  const de18de12 = (desconto: {
    descontoValor?: number | null;
    valorSemDesconto?: number | null;
    itemDesconto?: number | null;
    itemSemDesconto?: number | null;
  }) =>
    Movimentacao.create({
      idErp: '000001691487',
      numero: 3436,
      dataMovimentacao: new Date('2026-12-03T14:40:20Z'),
      valor: 57852,
      descontoValor: desconto.descontoValor ?? null,
      valorSemDesconto: desconto.valorSemDesconto ?? null,
      entrada: false,
      saida: true,
      ativo: true,
      itens: [
        MovimentacaoItem.create({
          nItem: 2,
          quantidade: 2,
          valorUnitario: 15.327,
          descontoValor: desconto.itemDesconto ?? null,
          valorUnitarioSemDesconto: desconto.itemSemDesconto ?? null,
          ativo: true,
        }),
      ],
      pagamentos: [],
    } as never);

  it('o desconto do cabeçalho chega ao banco com as duas casas da coluna', async () => {
    const { repo, cabecalhosCriados } = montar();

    await repo.sincronizar(
      de18de12({ descontoValor: 6428, valorSemDesconto: 64280 }),
    );

    expect(cabecalhosCriados[0].descontoValor).toBe('6428.00');
    expect(cabecalhosCriados[0].valorSemDesconto).toBe('64280.00');
  });

  it('o desconto do item chega com SEIS casas, como o unitário', async () => {
    const { repo, itensCriados } = montar();

    await repo.sincronizar(
      de18de12({ itemDesconto: 1.703, itemSemDesconto: 17.03 }),
    );

    expect(itensCriados[0].descontoValor).toBe('1.703000');
    expect(itensCriados[0].valorUnitarioSemDesconto).toBe('17.030000');
  });

  /**
   * O ERRO QUE ESTE TESTE PEGA, por extenso: um `?? 0` no mapeamento faria
   * cada documento antigo reenviado parecer "venda sem desconto nenhum" —
   * indistinguivel, no banco, de uma venda que realmente nao teve desconto.
   */
  it('sem desconto, grava NULO — e não zero', async () => {
    const { repo, cabecalhosCriados, itensCriados } = montar();

    await repo.sincronizar(de18de12({}));

    expect(cabecalhosCriados[0].descontoValor).toBeNull();
    expect(cabecalhosCriados[0].valorSemDesconto).toBeNull();
    expect(itensCriados[0].descontoValor).toBeNull();
    expect(itensCriados[0].valorUnitarioSemDesconto).toBeNull();
  });
});
