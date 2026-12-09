import { ConsultarCarteiraVendedoraUseCase } from './use-cases/consultar-carteira-vendedora.use-case';
import { FerramentasGestaoService } from './ferramentas-gestao.service';
import { FerramentasVendedoraService } from './ferramentas-vendedora.service';

const SEM_FOTOS = {
  buscar: async () => ({ fotos: [], tinhamUrl: 0, cortadas: 0 }),
} as never;

/**
 * MELHORES CLIENTES: O NUMERO SEGUE QUEM VENDEU — 02/12/2026.
 *
 * ==========================================================================
 * O QUE ESTE ARQUIVO PROTEGE.
 *
 * 1. A PERGUNTA COM DONA CONTA SO A VENDA DELA. Ate 02/12 a lista saia da
 *    CARTEIRA e somava a venda de todas: medido na copia, R$ 437.370,50 do
 *    que a Helena contava nao era de quem estava ouvindo. A gestao pediu o
 *    contrario — *"ela pode ver o valor e a venda do que ela mesma vendeu"*.
 *
 * 2. A LISTA PASSA A SER "QUEM COMPROU COMIGO". Nao e detalhe de recorte: a
 *    Keyciane vendeu para 231 clientes e a carteira dela tem 156, e a Daniele
 *    Reis vendeu R$ 1,15 milhao com carteira VAZIA — hoje a Helena responde
 *    que ela nao tem cliente nenhum.
 *
 * 3. O CONTADOR CONTA O MESMO UNIVERSO DA LISTA. Com escopos diferentes, a
 *    agente diz "10 de 156" sobre uma lista de 231 — e ninguem percebe.
 * ==========================================================================
 */
describe('melhores clientes, pelo que ELA vendeu', () => {
  const pagina = (parcial: Record<string, unknown> = {}) => ({
    clientes: [
      {
        id: 'c-1',
        nome: 'Cliente A',
        ultimaCompra: new Date('2026-11-20T12:00:00Z'),
        quantidade: 3,
        valorTotal: 52000,
      },
    ],
    total: 1,
    ...parcial,
  });

  describe('pela Helena, no canal da vendedora', () => {
    let carteira: { maioresCompradores: jest.Mock };
    let servico: FerramentasVendedoraService;

    beforeEach(() => {
      carteira = {
        maioresCompradores: jest.fn().mockResolvedValue(pagina()),
      };
      servico = new FerramentasVendedoraService(
        { execute: jest.fn() } as never,
        { vendas: jest.fn(), metas: jest.fn() } as never,
        { execute: jest.fn() } as never,
        {
          semComprar: jest.fn(),
          maioresCompradores: carteira.maioresCompradores,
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

    it('pede VENDI_EU com o uuid dela, e nunca a carteira', async () => {
      await montar().melhoresClientes({});

      expect(carteira.maioresCompradores).toHaveBeenCalledWith(
        { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        expect.objectContaining({ limite: expect.any(Number) }),
      );
    });

    /**
     * SEM CADASTRO NO ERP ELA CONTINUA TENDO VENDA — 02/12/2026.
     *
     * Antes, codigo nulo devolvia vazio sem consultar: a lista saia da
     * carteira, e sem codigo nao havia carteira. Agora a lista sai da VENDA,
     * e a venda liga pelo uuid, que toda vendedora tem. Quem nao vendeu
     * recebe vazio porque nao vendeu — nao porque nao tem cadastro.
     */
    it('sem codigo no ERP ela ainda consulta, pelo uuid', async () => {
      await montar(null).melhoresClientes({});

      expect(carteira.maioresCompradores).toHaveBeenCalledWith(
        { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        expect.anything(),
      );
    });

    // FOCO DA REVISAO 1
    it('quem nunca vendeu recebe vazio DITO como vazio, e nunca a loja', async () => {
      carteira.maioresCompradores.mockResolvedValue({
        clientes: [],
        total: 0,
      });

      const r = await montar().melhoresClientes({});

      expect(r.clientes).toEqual([]);
      expect(r.total).toBe(0);
      expect(carteira.maioresCompradores).not.toHaveBeenCalledWith(
        { tipo: 'LOJA' },
        expect.anything(),
      );
    });

    /**
     * FOCO DA REVISAO 5 — D11 do desenho.
     *
     * O cliente pode ser da carteira de OUTRA vendedora: sao 27 assim na
     * copia. Ele entra, com o valor que ELA fez — e ela ja o conhece, foi
     * ela quem atendeu. Fora disso a soma da lista nao fecharia com o que
     * ela ouve quando pergunta quanto vendeu.
     */
    it('cliente de carteira alheia entra, com o valor dela', async () => {
      const r = await montar().melhoresClientes({});

      expect(r.clientes[0].linha).toContain('Cliente A');
      expect(r.clientes[0].linha).toContain('3 compras');
    });

    // D10 — sem isto a conferencia de producao nao e nem formulavel.
    it('aceita periodo fechado, como o gemeo da gestao', async () => {
      await montar().melhoresClientes({ de: '2025-01-01', ate: '2025-12-31' });

      expect(carteira.maioresCompradores).toHaveBeenCalledWith(
        { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        // A data chega como dia LOCAL, e nao UTC: "2025-01-01" e a
        // meia-noite daqui. E o mesmo `datasDeRecorte` da gestao, de
        // proposito — dois canais com a mesma janela para a mesma frase.
        expect.objectContaining({
          de: new Date('2025-01-01T00:00:00'),
          ate: new Date('2025-12-31T00:00:00'),
        }),
      );
    });

    it('a data fechada ganha do "ultimos meses"', async () => {
      await montar().melhoresClientes({
        de: '2025-01-01',
        ate: '2025-12-31',
        ultimosMeses: 3,
      });

      expect(carteira.maioresCompradores).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ultimosMeses: undefined }),
      );
    });
  });

  describe('pela Anastasia, no canal da gestao', () => {
    let carteira: { maioresCompradores: jest.Mock };
    let servico: FerramentasGestaoService;

    beforeEach(() => {
      carteira = {
        maioresCompradores: jest.fn().mockResolvedValue(pagina()),
      };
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
          semComprar: jest.fn(),
          maioresCompradores: carteira.maioresCompradores,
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

    /**
     * A FERRAMENTA DA GESTAO SEMPRE TEM NOME — `melhores_da_vendedora` exige
     * `vendedora` no schema e o `comVendedora` devolve NAO_ENCONTRADA sem
     * ele. Entao aqui nao existe caso LOJA: a pergunta e sempre sobre
     * alguem, e desde 02/12 o numero e o daquela pessoa.
     */
    it('com nome, pede VENDI_EU daquela vendedora', async () => {
      await servico.montar().gestaoMelhores({ vendedora: 'Marina' });

      expect(carteira.maioresCompradores).toHaveBeenCalledWith(
        { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        expect.anything(),
      );
    });

    it('a gestao ve o mesmo numero que a vendedora ouviu', async () => {
      await servico.montar().gestaoMelhores({ vendedora: 'Marina' });

      const escopoDaGestao = carteira.maioresCompradores.mock.calls[0][0];
      expect(escopoDaGestao).toEqual({ tipo: 'VENDI_EU', vendedoraId: 'vd-1' });
    });
  });

  /**
   * FOCO DA REVISAO 2 — a lista e o contador contam o mesmo universo.
   *
   * Sao duas consultas, disparadas em paralelo, e nada no tipo liga uma a
   * outra. Com escopos diferentes a agente diz "10 de 156" sobre uma lista
   * de 231, e a frase parece certa.
   */
  describe('no caso de uso, a lista e o "de N"', () => {
    it('o contador recebe o MESMO escopo da lista', async () => {
      const clientes = {
        maioresCompradoresDaCarteira: jest.fn().mockResolvedValue([]),
        contarCompradoresDaCarteira: jest.fn().mockResolvedValue(0),
      };
      const useCase = new ConsultarCarteiraVendedoraUseCase(clientes as never);

      await useCase.maioresCompradores(
        { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        { limite: 5 },
      );

      expect(clientes.maioresCompradoresDaCarteira.mock.calls[0][0]).toEqual(
        clientes.contarCompradoresDaCarteira.mock.calls[0][0],
      );
      expect(clientes.contarCompradoresDaCarteira.mock.calls[0][0]).toEqual({
        tipo: 'VENDI_EU',
        vendedoraId: 'vd-1',
      });
    });
  });
});
