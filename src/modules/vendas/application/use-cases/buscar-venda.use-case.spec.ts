import { NotFoundException } from '@nestjs/common';
import type {
  IVendasLeituraRepository,
  VendaDetalhe,
} from '../../domain/ports/repositories/vendas-leitura-repository.port';
import { BuscarVendaUseCase } from './buscar-venda.use-case';

function makeRepoMock(): jest.Mocked<IVendasLeituraRepository> {
  return {
    listar: jest.fn(),
    detalhe: jest.fn(),
    resumoAgregado: jest.fn(),
    comparativoPorVendedora: jest.fn(),
    serieMensal: jest.fn(),
    empresasDoGrupo: jest.fn(),
  } as unknown as jest.Mocked<IVendasLeituraRepository>;
}

function detalhe(): VendaDetalhe {
  return {
    id: 'm1',
    codigoErp: '44321',
    numero: 44321,
    dataVenda: new Date('2026-12-22T13:00:00Z'),
    status: 'concluida',
    ativo: true,
    operacao: 'VENDA',
    empresa: 'A.T JEWEL',
    clienteId: 'c1',
    clienteNome: 'UMA CLIENTE',
    vendedoraId: 'v1',
    vendedoraNome: 'UMA VENDEDORA',
    valorTotal: 23841,
    descontoTotal: 0,
    valorSemDesconto: null,
    somaDosItens: 23841,
    itens: [],
    pagamentos: [],
  };
}

describe('BuscarVendaUseCase', () => {
  let useCase: BuscarVendaUseCase;
  let repo: jest.Mocked<IVendasLeituraRepository>;

  beforeEach(() => {
    repo = makeRepoMock();
    useCase = new BuscarVendaUseCase(repo);
  });

  it('devolve o detalhe quando o repositorio encontra', async () => {
    const venda = detalhe();
    repo.detalhe.mockResolvedValue(venda);

    const resultado = await useCase.execute('m1');

    expect(resultado).toBe(venda);
    expect(repo.detalhe).toHaveBeenCalledWith('m1', undefined);
  });

  it('repassa o recorte de vendedoras para o repositorio', async () => {
    repo.detalhe.mockResolvedValue(detalhe());

    await useCase.execute('m1', ['v1', 'v2']);

    expect(repo.detalhe).toHaveBeenCalledWith('m1', ['v1', 'v2']);
  });

  // FORA DO RECORTE TAMBEM CAI AQUI, e de proposito: o repositorio devolve
  // `null` tanto para o id que nao existe quanto para a venda de outra
  // equipe, e os dois viram 404. Um 403 confirmaria que a venda existe.
  it('lanca NotFoundException quando o repositorio devolve null', async () => {
    repo.detalhe.mockResolvedValue(null);

    await expect(useCase.execute('inexistente')).rejects.toThrow(NotFoundException);
  });
});
