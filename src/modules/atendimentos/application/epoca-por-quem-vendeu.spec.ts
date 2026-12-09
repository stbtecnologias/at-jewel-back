import { ConsultarCarteiraVendedoraUseCase } from './use-cases/consultar-carteira-vendedora.use-case';
import { FerramentasGestaoService } from './ferramentas-gestao.service';
import { FerramentasVendedoraService } from './ferramentas-vendedora.service';

const SEM_FOTOS = {
  buscar: async () => ({ fotos: [], tinhamUrl: 0, cortadas: 0 }),
} as never;

/**
 * QUEM COMPRA NAQUELA EPOCA: COMIGO — 02/12/2026.
 *
 * ==========================================================================
 * O QUE ESTE ARQUIVO PROTEGE.
 *
 * 1. A EPOCA E DE DESEMPENHO, entao segue a venda: "quem mais compra em
 *    outubro" vira "quem mais compra COMIGO em outubro". E a mesma regra do
 *    `melhores_clientes`, e nao a excecao do `sem_comprar`.
 *
 * 2. "A LOJA" CONTINUA SENDO ESCRITA COM TODAS AS LETRAS. O `porEpocaDaLoja`
 *    existia como metodo separado so para garantir isso — o discriminante
 *    passou a garantir pelo tipo, entao o metodo sumiu. O que nao pode sumir
 *    e a garantia: sem nome, a gestao pede `{ tipo: 'LOJA' }`.
 *
 * 3. SEM RECORTE, VAZIO — em qualquer escopo. Nem mes nem data comemorativa
 *    significa que a pergunta nao ficou de pe, e devolver a lista inteira
 *    ordenada por compras seria responder OUTRA coisa.
 * ==========================================================================
 */
describe('clientes por época, pelo que ELA vendeu', () => {
  const pagina = () => ({
    clientes: [
      {
        id: 'c-1',
        nome: 'Cliente A',
        ultimaCompra: new Date('2025-10-12T12:00:00Z'),
        quantidade: 4,
        valorTotal: 18000,
        anos: 3,
      },
    ],
    total: 1,
  });

  describe('pela Helena, no canal da vendedora', () => {
    let carteira: { porEpoca: jest.Mock };
    let servico: FerramentasVendedoraService;

    beforeEach(() => {
      carteira = { porEpoca: jest.fn().mockResolvedValue(pagina()) };
      servico = new FerramentasVendedoraService(
        { execute: jest.fn() } as never,
        { vendas: jest.fn(), metas: jest.fn() } as never,
        { execute: jest.fn() } as never,
        {
          semComprar: jest.fn(),
          maioresCompradores: jest.fn(),
          porFidelidade: jest.fn(),
          porEpoca: carteira.porEpoca,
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

    it('pede VENDI_EU com o uuid dela', async () => {
      await montar().clientesPorEpoca({ mes: 10 });

      expect(carteira.porEpoca).toHaveBeenCalledWith(
        { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        { mes: 10, dataComemorativa: undefined },
        expect.any(Number),
      );
    });

    it('sem codigo no ERP ela ainda consulta, pelo uuid', async () => {
      await montar(null).clientesPorEpoca({ mes: 10 });

      expect(carteira.porEpoca).toHaveBeenCalledWith(
        { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        expect.anything(),
        expect.any(Number),
      );
    });
  });

  describe('pela Anastasia, no canal da gestao', () => {
    let carteira: { porEpoca: jest.Mock };
    let servico: FerramentasGestaoService;

    beforeEach(() => {
      carteira = { porEpoca: jest.fn().mockResolvedValue(pagina()) };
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
          maioresCompradores: jest.fn(),
          porFidelidade: jest.fn(),
          porEpoca: carteira.porEpoca,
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

    // `verLoja` e a permissao de ver a loja: sem ela a ferramenta exige
    // nome, e o caminho da loja nem e alcancado.
    it('SEM nome, a pergunta e da LOJA — e isso continua escrito', async () => {
      await servico.montar({ verLoja: true }).gestaoEpoca({ mes: 10 });

      expect(carteira.porEpoca).toHaveBeenCalledWith(
        { tipo: 'LOJA' },
        { mes: 10, dataComemorativa: undefined },
        expect.any(Number),
      );
    });

    it('COM nome, conta so a venda daquela vendedora', async () => {
      await servico.montar().gestaoEpoca({ vendedora: 'Marina', mes: 10 });

      expect(carteira.porEpoca).toHaveBeenCalledWith(
        { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        expect.anything(),
        expect.any(Number),
      );
    });
  });

  describe('no caso de uso', () => {
    const repo = () => ({ compradoresPorEpoca: jest.fn().mockResolvedValue({ clientes: [], total: 0 }) });

    it('repassa o escopo inteiro ao repositorio', async () => {
      const clientes = repo();
      const useCase = new ConsultarCarteiraVendedoraUseCase(clientes as never);

      await useCase.porEpoca({ tipo: 'VENDI_EU', vendedoraId: 'vd-1' }, { mes: 10 });

      expect(clientes.compradoresPorEpoca.mock.calls[0][0]).toEqual({
        tipo: 'VENDI_EU',
        vendedoraId: 'vd-1',
      });
    });

    it('sem mes e sem data comemorativa devolve vazio, em qualquer escopo', async () => {
      const clientes = repo();
      const useCase = new ConsultarCarteiraVendedoraUseCase(clientes as never);

      const r = await useCase.porEpoca({ tipo: 'LOJA' }, {});

      expect(r).toEqual({ clientes: [], total: 0 });
      expect(clientes.compradoresPorEpoca).not.toHaveBeenCalled();
    });
  });
});
