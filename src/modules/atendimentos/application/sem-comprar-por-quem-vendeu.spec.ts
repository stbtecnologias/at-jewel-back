import { ConsultarCarteiraVendedoraUseCase } from './use-cases/consultar-carteira-vendedora.use-case';
import { FerramentasGestaoService } from './ferramentas-gestao.service';
import { FerramentasVendedoraService } from './ferramentas-vendedora.service';

const SEM_FOTOS = {
  buscar: async () => ({ fotos: [], tinhamUrl: 0, cortadas: 0 }),
} as never;

/**
 * CLIENTES SEM COMPRAR: A EXCECAO DA REGRA — 02/12/2026.
 *
 * ==========================================================================
 * AQUI OS DOIS CANAIS DIVERGEM, E E DE PROPOSITO.
 *
 * "Melhores clientes" mede desempenho, entao segue a venda nos dois canais.
 * "Sem comprar" e lista de quem ligar, e a gestao PRECISA saber que o cliente
 * comprou — mesmo que tenha sido com outra pessoa. Decisao do Lucas (D2/D3):
 *
 *   Helena  -> CARTEIRA_POR_MIM: a carteira dela, a ultima compra COM ELA.
 *   Gestao  -> CARTEIRA:         a carteira dela, a ultima compra REAL.
 *
 * O efeito na Helena e conhecido e aceito: um cliente que comprou semana
 * passada com outra vendedora aparece para ela como parado, e ela liga.
 *
 * E A LISTA CONTINUA SENDO A CARTEIRA nos dois (D4): "quem nao comprou" nao
 * pode sair de "quem comprou comigo", que seria vazio por definicao.
 * ==========================================================================
 */
describe('clientes sem comprar', () => {
  const pagina = (parcial: Record<string, unknown> = {}) => ({
    clientes: [
      {
        id: 'c-1',
        nome: 'Cliente A',
        ultimaCompra: new Date('2026-02-10T12:00:00Z'),
        quantidade: 3,
        valorTotal: 9000,
      },
    ],
    total: 1,
    deslocamento: 0,
    ...parcial,
  });

  describe('pela Helena, no canal da vendedora', () => {
    let carteira: { semComprar: jest.Mock };
    let servico: FerramentasVendedoraService;

    beforeEach(() => {
      carteira = { semComprar: jest.fn().mockResolvedValue(pagina()) };
      servico = new FerramentasVendedoraService(
        { execute: jest.fn() } as never,
        { vendas: jest.fn(), metas: jest.fn() } as never,
        { execute: jest.fn() } as never,
        {
          semComprar: carteira.semComprar,
          maioresCompradores: jest.fn(),
          porFidelidade: jest.fn(),
        } as never,
        { execute: jest.fn() } as never,
        { execute: jest.fn() } as never,
        { resumo: jest.fn(), listar: jest.fn() } as never,
        { listarPorVendedora: jest.fn().mockResolvedValue([]) } as never,
        { execute: jest.fn() } as never,
        { pecasPorFaixa: jest.fn() } as never,
        { guardar: jest.fn(), pegar: jest.fn() } as never,
        { montar: jest.fn().mockResolvedValue('dossie') } as never,
        // A agenda: remarcar e cancelar compromisso.
        { handlers: () => ({}) } as never,
      );
    });

    const montar = (codigoErp: string | null = 'SEED-VD01') =>
      servico.montar({ vendedoraId: 'vd-1', codigoErp });

    it('pede CARTEIRA_POR_MIM: a carteira dela, a venda dela', async () => {
      await montar().clientesSemComprar({ meses: 6 });

      expect(carteira.semComprar).toHaveBeenCalledWith(
        {
          tipo: 'CARTEIRA_POR_MIM',
          vendedoraCodigoErp: 'SEED-VD01',
          vendedoraId: 'vd-1',
        },
        expect.any(Date),
        undefined,
      );
    });

    /**
     * SEM CODIGO NO ERP NAO HA CARTEIRA, e aqui a lista E a carteira — ao
     * contrario do `melhores_clientes`, que passou a sair da venda. A guarda
     * fica, e por isso o escopo nao cai para nada: devolve vazio.
     */
    it('sem codigo no ERP devolve vazio, e nunca consulta', async () => {
      const r = await montar(null).clientesSemComprar({ meses: 6 });

      expect(carteira.semComprar).not.toHaveBeenCalled();
      expect(r.clientes).toEqual([]);
      expect(r.total).toBe(0);
    });

    // D12 — "nunca comprou" viraria mentira: o cliente comprou, com outra.
    it('quem nunca comprou COM ELA e dito assim, com todas as letras', async () => {
      carteira.semComprar.mockResolvedValue(
        pagina({
          clientes: [
            {
              id: 'c-2',
              nome: 'Cliente B',
              ultimaCompra: null,
              quantidade: 0,
              valorTotal: 0,
            },
          ],
        }),
      );

      const r = await montar().clientesSemComprar({ meses: 6 });

      expect(r.clientes[0].linha).toBe('Cliente B — nunca comprou com você');
    });

    it('a contagem na linha e a das compras COM ELA', async () => {
      const r = await montar().clientesSemComprar({ meses: 6 });

      expect(r.clientes[0].linha).toContain('3 compras com você');
      // "no total" era justamente o numero que a gestao proibiu.
      expect(r.clientes[0].linha).not.toContain('no total');
    });

    // FOCO DA REVISAO 4
    it('a pagina seguinte leva o mesmo escopo, e o arquivo comeca do zero', async () => {
      await montar().clientesSemComprar({ meses: 6, aPartirDe: 20 });

      const escopos = carteira.semComprar.mock.calls.map((c) => c[0]);
      expect(escopos).toHaveLength(2);
      expect(escopos[0]).toEqual(escopos[1]);
      expect(carteira.semComprar.mock.calls[0][2]).toBe(20);
      expect(carteira.semComprar.mock.calls[1][2]).toBe(0);
    });
  });

  describe('pela Anastasia, no canal da gestao', () => {
    let carteira: { semComprar: jest.Mock };
    let servico: FerramentasGestaoService;

    beforeEach(() => {
      carteira = { semComprar: jest.fn().mockResolvedValue(pagina()) };
      servico = new FerramentasGestaoService(
        {
          execute: jest.fn().mockResolvedValue({
            status: 'OK',
            id: 'vd-1',
            nome: 'Marina',
            codigoErp: 'SEED-VD01',
          }),
        } as never,
        { execute: jest.fn() } as never,
        { execute: jest.fn() } as never,
        { execute: jest.fn() } as never,
        { porMes: jest.fn(), porPeriodo: jest.fn() } as never,
        { porRecorte: jest.fn(), porDatas: jest.fn() } as never,
        { vendedoraDaSessao: (s: string) => s } as never,
        { listarSessoes: jest.fn().mockResolvedValue([]) } as never,
        { itens: jest.fn() } as never,
        { execute: jest.fn() } as never,
        SEM_FOTOS,
        { execute: jest.fn() } as never,
        { vendas: jest.fn(), metas: jest.fn() } as never,
        {
          semComprar: carteira.semComprar,
          maioresCompradores: jest.fn(),
          porFidelidade: jest.fn(),
        } as never,
        { execute: jest.fn() } as never,
        { resumo: jest.fn(), listar: jest.fn() } as never,
        { doDia: jest.fn() } as never,
        { execute: jest.fn() } as never,
        { listar: jest.fn(), buscarPorId: jest.fn() } as never,
        { buscarPorNomeParcial: jest.fn() } as never,
        { listarAguardandoGestao: jest.fn() } as never,
        { entre: jest.fn().mockResolvedValue([]) } as never,
        { listar: jest.fn().mockResolvedValue([]) } as never,
        { guardar: jest.fn(), pegar: jest.fn() } as never,
        { execute: jest.fn() } as never,
        { texto: jest.fn() } as never,
        { execute: jest.fn() } as never,
        { findByCodigoErp: jest.fn() } as never,
        { criarFoto: jest.fn() } as never,
        { montar: jest.fn().mockResolvedValue('dossie') } as never,
        { execute: jest.fn() } as never,
        { listar: jest.fn().mockResolvedValue([]) } as never,
      );
    });

    it('pede CARTEIRA: a carteira dela, a data REAL', async () => {
      await servico.montar().gestaoCarteira({ vendedora: 'Marina', meses: 6 });

      expect(carteira.semComprar).toHaveBeenCalledWith(
        { tipo: 'CARTEIRA', vendedoraCodigoErp: 'SEED-VD01' },
        expect.any(Date),
        undefined,
      );
    });

    it('e o texto dela continua sendo o de sempre', async () => {
      const r = await servico.montar().gestaoCarteira({
        vendedora: 'Marina',
        meses: 6,
      });

      expect(r.linhas[0]).toContain('3 compras no total');
    });
  });

  /**
   * FOCO DA REVISAO 2 — a lista e o "de N" contam o mesmo universo.
   */
  describe('no caso de uso', () => {
    it('o contador recebe o MESMO escopo da lista', async () => {
      const clientes = {
        inativosDaCarteira: jest.fn().mockResolvedValue([]),
        contarInativosDaCarteira: jest.fn().mockResolvedValue(0),
      };
      const useCase = new ConsultarCarteiraVendedoraUseCase(clientes as never);

      await useCase.semComprar(
        {
          tipo: 'CARTEIRA_POR_MIM',
          vendedoraCodigoErp: 'SEED-VD01',
          vendedoraId: 'vd-1',
        },
        new Date('2026-06-01T00:00:00Z'),
      );

      expect(clientes.inativosDaCarteira.mock.calls[0][0]).toEqual(
        clientes.contarInativosDaCarteira.mock.calls[0][0],
      );
    });
  });
});
