import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { SincronizarMovimentacaoDto } from '../infrastructure/http/dto/sincronizar-movimentacao.dto';
import { Movimentacao } from '../domain/entities/movimentacao.entity';
import { MovimentacaoItem } from '../domain/entities/movimentacao-item.entity';
import { IMovimentacaoRepository } from '../domain/ports/repositories/movimentacao-repository.port';
import { ResolverReferenciasErpService } from './resolver-referencias-erp.service';
import {
  SincronizarMovimentacaoInput,
  SincronizarMovimentacaoUseCase,
} from './use-cases/sincronizar-movimentacao.use-case';

/**
 * ==========================================================================
 * O DESCONTO QUE O ERP PASSOU A MANDAR — 18/12/2026.
 *
 * A movimentação nasceu em 16/09 com a premissa escrita na migração 46:
 *
 *   "Preço praticado na linha. Já vem com desconto aplicado — o ERP NÃO manda
 *    campo de desconto separado, e a soma dos itens bate o cabeçalho."
 *
 * Em 18/12 o integrador mandou o payload abaixo, e a premissa caiu: ele TEM o
 * desconto, nos dois níveis, e manda o valor cheio junto.
 *
 * O QUE NÃO MUDA, e é o que faz esta mudança ser barata: `valor` e
 * `valorUnitario` continuam sendo o LÍQUIDO, exatamente como hoje. As contas
 * do payload de 18/12 fecham nos dois níveis:
 *
 *   cabeçalho:  64.280 − 6.428 = 57.852 = `valor`
 *   item 1:     30.220 − 3.022 = 27.198 = `valorUnitario`
 *   item 2:     17.030 − 1.703 = 15.327 = `valorUnitario`
 *   itens com desconto:  27.198×1 + 15.327×2 = 57.852 = o cabeçalho
 *   itens sem desconto:  30.220   + 17.030×2 = 64.280 = `valorSemDesconto`
 *
 * NO ITEM, O DESCONTO É POR UNIDADE, e esta é a descoberta que decidiu o nome
 * da coluna: no item 2, 17.030 − 15.327 = 1.703 com quantidade DOIS. O
 * desconto da LINHA é 3.406. Guardar isto como "desconto do item" convidaria a
 * somar errado para sempre, então a coluna se chama `desconto_valor_unitario`.
 *
 * E NÃO HÁ TRAVA DE CONSISTÊNCIA, de propósito. A venda recusa documento que
 * não fecha; a movimentação é ESPELHO, e o caso de uso já diz por quê:
 * "recusar aqui faria o documento sumir". Documento estranho guardado é
 * problema visível; documento recusado é buraco que só aparece no fechamento.
 * ==========================================================================
 */

/**
 * O envio de 18/12/2026, já NA GRAFIA DA CASA.
 *
 * Os números são os dele, intactos. Os nomes dos três campos de desconto não:
 * ele mandou `descontovalor`, `valorsemdesconto` e `valorUnitariosemdesconto`
 * grudados e minúsculos, e em 18/12 o Lucas decidiu padronizar antes de ligar.
 * Os dois testes de grafia antiga, mais abaixo, guardam o que acontece se ela
 * voltar.
 */
const DE_18_12 = {
  idErpMovimentacao: '000001691487',
  numero: 3436.0,
  dataMovimentacao: '2026-12-03T14:40:20',
  idEmpresa: '9ee6f101-31c7-4152-955c-c692972bd196',
  idOperacao: 'b6b3f9c9-9f3d-4083-865f-9ce556395c1e',
  idGrupoOrigem: '8d55f505-fe18-41cd-893f-6bb2130b501f',
  idGrupoDestino: 'd50433dd-dcbe-46f9-89ce-f908423a4244',
  idEntidadeOrigem: '138e820c-773f-4541-b53d-cecbbb865460',
  idEntidadeDestino: 'dd334e1c-f013-4353-aba1-95f87a08d2ce',
  idVendedora: '61504042-9838-490f-b209-43f5808f3e9e',
  valor: 57852.0,
  descontoValor: 6428.0,
  valorSemDesconto: 64280.0,
  entrada: 1.0,
  saida: 1.0,
  itens: [
    {
      idErpItem: '000001691487',
      nItem: 1.0,
      quantidade: 1.0,
      valorUnitario: 27198.0,
      descontoValor: 3022.0,
      valorUnitarioSemDesconto: 30220.0,
      idProduto: 'c9a5918f-d0b1-4a83-84b8-b6930d5f83a5',
    },
    {
      idErpItem: '000001691487',
      nItem: 2.0,
      quantidade: 2.0,
      valorUnitario: 15327.0,
      descontoValor: 1703.0,
      valorUnitarioSemDesconto: 17030.0,
      idProduto: '1d88b1c4-d384-4216-bd1d-7478253c3bdb',
    },
  ],
  pagamentos: [],
};

/** A validação EXATA do `main.ts` — é ela que recusa campo desconhecido. */
function validar(payload: unknown) {
  const dto = plainToInstance(SincronizarMovimentacaoDto, payload);
  const erros = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, erros };
}

describe('o desconto que o ERP manda — o DTO', () => {
  it('aceita o payload de 18/12 inteiro, com os quatro campos novos', () => {
    const { erros } = validar(DE_18_12);
    expect(erros.map((e) => e.property)).toEqual([]);
  });

  it('carrega o desconto e o valor cheio do cabeçalho', () => {
    const { dto } = validar(DE_18_12);
    expect(dto.descontoValor).toBe(6428);
    expect(dto.valorSemDesconto).toBe(64280);
    // O líquido NÃO muda de sentido: continua sendo `valor`.
    expect(dto.valor).toBe(57852);
  });

  it('no item, o desconto é por UNIDADE — e a conta prova', () => {
    const { dto } = validar(DE_18_12);
    const segundo = dto.itens?.[1];
    expect(segundo?.descontoValor).toBe(1703);
    expect(segundo?.valorUnitarioSemDesconto).toBe(17030);
    expect(
      (segundo?.valorUnitarioSemDesconto ?? 0) - (segundo?.valorUnitario ?? 0),
    ).toBe(1703);
    expect(segundo?.quantidade).toBe(2);
  });

  /**
   * A GRAFIA ANTIGA NÃO ENTRA MAIS, E ESTE TESTE É O AVISO.
   *
   * O primeiro envio veio grudado e minúsculo (`descontovalor`,
   * `valorUnitariosemdesconto`) no meio de um payload todo camelCase. Por um
   * dia a API aceitou as duas formas; em 18/12 o Lucas decidiu que a grafia é
   * a da casa, e a dele saiu.
   *
   * O PREÇO ESTÁ MEDIDO AQUI: com `forbidNonWhitelisted`, a grafia antiga não
   * perde o desconto — perde o DOCUMENTO INTEIRO, com 400. É caro de
   * propósito. O barato seria aceitar e descobrir no fechamento que metade
   * dos documentos entrou sem desconto, calada.
   */
  it('a grafia antiga derruba o documento inteiro — não só o desconto', () => {
    const { erros } = validar({
      ...DE_18_12,
      descontoValor: undefined,
      valorSemDesconto: undefined,
      descontovalor: 6428.0,
      valorsemdesconto: 64280.0,
    });
    expect(erros.map((e) => e.property).sort()).toEqual([
      'descontovalor',
      'valorsemdesconto',
    ]);
  });

  it('a grafia antiga no item também derruba', () => {
    const { erros } = validar({
      ...DE_18_12,
      itens: [
        {
          idErpItem: '000001691487',
          nItem: 1.0,
          quantidade: 1.0,
          valorUnitario: 27198.0,
          descontovalor: 3022.0,
          valorUnitariosemdesconto: 30220.0,
          idProduto: 'c9a5918f-d0b1-4a83-84b8-b6930d5f83a5',
        },
      ],
    });
    const doItem = erros.find((e) => e.property === 'itens')?.children?.[0];
    expect(doItem?.children?.map((e) => e.property).sort()).toEqual([
      'descontovalor',
      'valorUnitariosemdesconto',
    ]);
  });

  it('documento sem desconto continua entrando, como as 1.287 de hoje', () => {
    const semDesconto = { ...DE_18_12 };
    delete (semDesconto as Record<string, unknown>).descontoValor;
    delete (semDesconto as Record<string, unknown>).valorSemDesconto;
    const { dto, erros } = validar(semDesconto);
    expect(erros.map((e) => e.property)).toEqual([]);
    expect(dto.descontoValor).toBeUndefined();
  });
});

describe('o desconto que o ERP manda — a entidade', () => {
  const base = {
    idErp: '000001691487',
    dataMovimentacao: new Date('2026-12-03T14:40:20'),
    valor: 57852,
    itens: [],
    pagamentos: [],
  };

  it('guarda o desconto e o valor cheio do documento', () => {
    const mov = Movimentacao.create({
      ...base,
      descontoValor: 6428,
      valorSemDesconto: 64280,
    });
    expect(mov.descontoValor).toBe(6428);
    expect(mov.valorSemDesconto).toBe(64280);
  });

  it('sem desconto, os dois ficam NULOS — e nulo não é zero', () => {
    const mov = Movimentacao.create(base);
    expect(mov.descontoValor).toBeNull();
    expect(mov.valorSemDesconto).toBeNull();
  });

  it('o item guarda o desconto POR UNIDADE e o unitário cheio', () => {
    const item = MovimentacaoItem.create({
      nItem: 2,
      quantidade: 2,
      valorUnitario: 15327,
      descontoValor: 1703,
      valorUnitarioSemDesconto: 17030,
    });
    expect(item.descontoValor).toBe(1703);
    expect(item.valorUnitarioSemDesconto).toBe(17030);
  });
});

function repoDublê(): jest.Mocked<IMovimentacaoRepository> {
  return {
    sincronizar: jest.fn(async (mov: Movimentacao) => ({
      mov,
      criada: true,
    })),
    buscarPorId: jest.fn(),
    buscarPorIdErp: jest.fn(),
    listar: jest.fn(),
  } as unknown as jest.Mocked<IMovimentacaoRepository>;
}

function resolvedorQueNãoAcha(): ResolverReferenciasErpService {
  const nada = jest.fn(async (bruto: unknown) => ({
    id: null,
    idErp:
      bruto === null || bruto === undefined || String(bruto).trim() === ''
        ? null
        : String(bruto).trim(),
  }));
  return {
    operacao: nada,
    empresa: nada,
    grupoEstoque: nada,
    cliente: nada,
    vendedora: nada,
    produto: nada,
    formaPagamento: nada,
    entidade: jest.fn(async () => null),
  } as unknown as ResolverReferenciasErpService;
}

describe('o desconto que o ERP manda — a ingestão', () => {
  function montar() {
    const repo = repoDublê();
    const useCase = new SincronizarMovimentacaoUseCase(
      repo,
      resolvedorQueNãoAcha(),
    );
    return { useCase, repo };
  }

  const doDocumento: SincronizarMovimentacaoInput = {
    idErpMovimentacao: '000001691487',
    dataMovimentacao: '2026-12-03T14:40:20',
    valor: 57852,
    descontoValor: 6428,
    valorSemDesconto: 64280,
    itens: [
      {
        nItem: 2,
        quantidade: 2,
        valorUnitario: 15327,
        descontoValor: 1703,
        valorUnitarioSemDesconto: 17030,
      },
    ],
  };

  it('leva o desconto do cabeçalho e o do item até a entidade gravada', async () => {
    const { useCase, repo } = montar();
    await useCase.execute(doDocumento);

    const gravada = repo.sincronizar.mock.calls[0][0];
    expect(gravada.descontoValor).toBe(6428);
    expect(gravada.valorSemDesconto).toBe(64280);
    expect(gravada.itens[0].descontoValor).toBe(1703);
    expect(gravada.itens[0].valorUnitarioSemDesconto).toBe(17030);
  });

  /**
   * ESPELHO NÃO RECUSA. A venda tem trava (`valor_total = bruto − desconto`);
   * aqui não há, e é decisão — o caso de uso já guarda documento cuja soma de
   * itens não bate o cabeçalho pelo mesmo motivo.
   */
  it('documento cuja conta NÃO fecha entra assim mesmo', async () => {
    const { useCase, repo } = montar();
    await useCase.execute({
      ...doDocumento,
      valor: 100,
      descontoValor: 50,
      valorSemDesconto: 999,
    });

    const gravada = repo.sincronizar.mock.calls[0][0];
    expect(gravada.valor).toBe(100);
    expect(gravada.descontoValor).toBe(50);
    expect(gravada.valorSemDesconto).toBe(999);
  });
});
