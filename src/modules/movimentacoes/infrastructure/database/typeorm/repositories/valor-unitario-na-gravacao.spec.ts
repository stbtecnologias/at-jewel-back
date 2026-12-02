import { Movimentacao } from '../../../../domain/entities/movimentacao.entity';
import { MovimentacaoItem } from '../../../../domain/entities/movimentacao-item.entity';
import { MovimentacaoRepository } from './movimentacao.repository';

/**
 * O TERCEIRO PORTAO — 02/12/2026.
 *
 * ==========================================================================
 * O QUE ESTE ARQUIVO PROTEGE.
 *
 * O integrador precisa de seis casas no `valorUnitario` porque o ERP rateia
 * o desconto do documento entre os itens. Dois portoes foram abertos para
 * isso: o validador do DTO e a coluna (migracao 82).
 *
 * HAVIA UM TERCEIRO, E ELE NAO ESTAVA NO CAMINHO OBVIO: o mapeamento para o
 * ORM fazia `i.valorUnitario.toFixed(2)`. O numero chegava inteiro na API,
 * passava pela validacao, cabia na coluna — e era cortado na ultima linha
 * antes do INSERT, em silencio.
 *
 * Com os tres portoes abertos menos este, o conserto inteiro nao faria nada:
 * o integrador receberia 200 e a soma dos itens continuaria dez centavos
 * abaixo do total do documento.
 *
 * ESTE TESTE EXISTE PORQUE A CASA NAO TESTA REPOSITORIO: o defeito nao
 * apareceria em nenhuma suite, e so em producao, como diferenca de centavo
 * que ninguem liga a este commit.
 * ==========================================================================
 */
describe('o valor unitário na gravação', () => {
  /** Captura o que o repositório entrega ao ORM, sem banco nenhum. */
  function montar() {
    const criados: Record<string, unknown>[] = [];

    const itemRepo = {
      create: (x: Record<string, unknown>) => {
        criados.push(x);
        return x;
      },
      save: async (rows: unknown[]) => rows,
      delete: async () => undefined,
    };
    const cabecalho = {
      id: 'mov-1',
      idErp: '000000265774',
      idErpBruto: '000000265774',
      numero: 208,
      dataMovimentacao: new Date('2024-05-10T10:35:18Z'),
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
      valor: '21550.00',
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
      create: (x: unknown) => x,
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
      criados,
    };
  }

  /** O item 1 do documento que o integrador mandou em 02/12. */
  const comRateio = (valorUnitario: number) =>
    Movimentacao.create({
      idErp: '000000265774',
      numero: 208,
      dataMovimentacao: new Date('2024-05-10T10:35:18Z'),
      valor: 21550,
      entrada: false,
      saida: true,
      ativo: true,
      itens: [
        MovimentacaoItem.create({
          nItem: 1,
          quantidade: 24,
          valorUnitario,
          ativo: true,
        }),
      ],
      pagamentos: [],
    } as never);

  it('as seis casas do rateio chegam ao banco', async () => {
    const { repo, criados } = montar();

    await repo.sincronizar(comRateio(504.092085));

    expect(criados[0].valorUnitario).toBe('504.092085');
  });

  /**
   * O ERRO QUE ESTE TESTE PEGA, por extenso: com `toFixed(2)` o valor virava
   * `'504.09'`, e 24 x 504,09 da R$ 12.098,16 — cinco centavos abaixo dos
   * R$ 12.098,21 que o documento diz.
   */
  it('não arredonda o preço antes de multiplicar', async () => {
    const { repo, criados } = montar();

    await repo.sincronizar(comRateio(504.092085));

    expect(criados[0].valorUnitario).not.toBe('504.09');
    expect(Number(criados[0].valorUnitario) * 24).toBeCloseTo(12098.21004, 5);
  });

  /** A quantidade continua em quatro casas, como a coluna dela. */
  it('a quantidade continua com quatro casas', async () => {
    const { repo, criados } = montar();

    await repo.sincronizar(comRateio(504.092085));

    expect(criados[0].quantidade).toBe('24.0000');
  });
});
